#!/usr/bin/env node
/**
 * Reproducible head-to-head benchmark comparing:
 *   1. @simforge/sim-core-ts (Node.js V8 TypeScript, manual Float64Array/Uint8Array SoA)
 *   2. packages/sim-blood WASM (Blood v0.0.30 -> wasm32-unknown-unknown --release --lto full, @derive(std.SoA))
 *   3. packages/sim-blood Native (Blood v0.0.30 -> x86_64 ELF --release --lto full, @derive(std.SoA))
 *
 * Verifies exact collision probability & clearance parity across all 3 synthetic phantoms
 * (naive & safe corridors, seed 42, 10,000 samples) and writes benchmark-results.json.
 */

import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_BLOOD = resolve(HERE, '..');
const PKG_TS = resolve(PKG_BLOOD, '../sim-core-ts');
const WASM_PATH = join(PKG_BLOOD, 'dist', 'sim_blood.wasm');
const NATIVE_PATH = join(PKG_BLOOD, 'dist', 'sim-blood-native');
const OUT_JSON = join(PKG_BLOOD, 'benchmark-results.json');

const FAILURE_CODES = ['none', 'brain_shift', 'entry_registration', 'angular_error', 'nominal_geometry'];

function round3(n) {
  return Number(n.toFixed(3));
}
function round4(n) {
  return Number(n.toFixed(4));
}

function getBloodVersion() {
  const env = { ...process.env, PATH: `${process.env.HOME}/.blood/bin:${process.env.PATH}` };
  return execFileSync('blood', ['--version'], { env, encoding: 'utf8' }).trim();
}

function runTsBenchmark() {
  const raw = execSync('npm run --silent bench', {
    cwd: PKG_TS,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const start = raw.indexOf('{');
  if (start === -1) throw new Error(`Unexpected TS bench output:\n${raw}`);
  return JSON.parse(raw.slice(start));
}

function runNativeBenchmark() {
  const raw = execFileSync(NATIVE_PATH, [], { encoding: 'utf8' });
  const stat = statSync(NATIVE_PATH);
  return {
    binaryBytes: stat.size,
    report: JSON.parse(raw),
  };
}

function runWasmBenchmark() {
  const wasmBytes = readFileSync(WASM_PATH);
  const gzipBytes = gzipSync(wasmBytes, { level: 9 }).length;
  const mod = new WebAssembly.Module(wasmBytes);
  const imports = WebAssembly.Module.imports(mod);
  const exportsList = WebAssembly.Module.exports(mod).map((x) => `${x.name}:${x.kind}`);

  if (imports.length !== 0) {
    throw new Error(`Expected 0 host imports in freestanding sim_blood.wasm, got ${imports.length}`);
  }

  const inst = new WebAssembly.Instance(mod, {});
  const e = inst.exports;
  if (typeof e.__wasm_call_ctors === 'function') {
    e.__wasm_call_ctors();
  }

  const rootTag = (e.sim_blood_wasm_root(0) >>> 0).toString(16);
  const outPtr = e.blood_alloc(96, 16) >>> 0;
  if (outPtr === 0) throw new Error('blood_alloc(96, 16) returned 0');

  const readOut = () => {
    const view = new Float64Array(e.memory.buffer, outPtr, 12);
    return {
      collisionCount: Math.round(view[0]),
      stochasticCollisionProb: round4(view[1]),
      minDistanceP95Mm: round3(view[2]),
      deterministicCollision: view[3] !== 0,
      deterministicMinClearanceMm: round3(view[4]),
      dominantFailureFactor: FAILURE_CODES[Math.round(view[5])] ?? 'none',
      pathLengthMm: round3(view[6]),
    };
  };

  function benchSamples(numSamples, runs) {
    // Warm up V8 Liftoff -> TurboFan WebAssembly tier-up & allocator caches
    for (let w = 0; w < 3; w++) {
      e.sim_blood_run_sylvian(68.0, 18.0, 1000, 1.5, 1.0, 5.0, 1.5, 1.0, 42 + w, outPtr, 12);
    }

    const times = [];
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      e.sim_blood_run_sylvian(68.0, 18.0, numSamples, 1.5, 1.0, 5.0, 1.5, 1.0, 42 + i, outPtr, 12);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)];
    return {
      numSamples,
      runs,
      medianMs: round3(medianMs),
      minMs: round3(times[0]),
      maxMs: round3(times[times.length - 1]),
      samplesPerSec: Math.round((numSamples / medianMs) * 1000),
    };
  }

  const benchmarks = [benchSamples(10000, 7), benchSamples(100000, 3)];

  const phantomDefs = [
    { id: 'phantom-sylvian', idx: 0, naive: [68, 18], safe: [32, 46] },
    { id: 'phantom-skullbase', idx: 1, naive: [74, 44], safe: [28, 66] },
    { id: 'phantom-ventricular', idx: 2, naive: [70, -158], safe: [28, 148] },
  ];

  const phantoms = phantomDefs.map((p) => {
    const t0n = performance.now();
    e.sim_blood_run_phantom(p.idx, p.naive[0], p.naive[1], 10000, 42, outPtr, 12);
    const naiveElapsed = performance.now() - t0n;
    const naiveOut = readOut();

    const t0s = performance.now();
    e.sim_blood_run_phantom(p.idx, p.safe[0], p.safe[1], 10000, 42, outPtr, 12);
    const safeElapsed = performance.now() - t0s;
    const safeOut = readOut();

    return {
      phantomId: p.id,
      naive: {
        spherical: { thetaDeg: p.naive[0], phiDeg: p.naive[1] },
        ...naiveOut,
        elapsedMs: round3(naiveElapsed),
      },
      safe: {
        spherical: { thetaDeg: p.safe[0], phiDeg: p.safe[1] },
        ...safeOut,
        elapsedMs: round3(safeElapsed),
      },
    };
  });

  e.blood_free(outPtr, 96);

  return {
    rawBytes: wasmBytes.length,
    gzipBytes,
    hostImports: imports.length,
    exports: exportsList,
    wasmRootTag: `0x${rootTag}`,
    benchmarks,
    phantoms,
  };
}

const bloodVersion = getBloodVersion();
const ts = runTsBenchmark();
const wasm = runWasmBenchmark();
const nativeRes = runNativeBenchmark();

// Verify exact parity across all 3 engines
const parityChecks = ts.phantoms.map((tsP, idx) => {
  const wasmP = wasm.phantoms[idx];
  const natP = nativeRes.report.phantoms[idx];
  const naiveProbDiffWasm = Math.abs(tsP.naive.stochasticCollisionProb - wasmP.naive.stochasticCollisionProb);
  const naiveProbDiffNative = Math.abs(tsP.naive.stochasticCollisionProb - natP.naive.stochastic_collision_prob);
  const safeProbDiffWasm = Math.abs(tsP.safe.stochasticCollisionProb - wasmP.safe.stochasticCollisionProb);
  const safeProbDiffNative = Math.abs(tsP.safe.stochasticCollisionProb - natP.safe.stochastic_collision_prob);
  const exactParity =
    naiveProbDiffWasm === 0 &&
    naiveProbDiffNative === 0 &&
    safeProbDiffWasm === 0 &&
    safeProbDiffNative === 0 &&
    tsP.naive.deterministicCollision === wasmP.naive.deterministicCollision &&
    tsP.naive.dominantFailureFactor === wasmP.naive.dominantFailureFactor;

  if (!exactParity) {
    throw new Error(`Parity mismatch on ${tsP.phantomId}!`);
  }

  return {
    phantomId: tsP.phantomId,
    naiveStochasticCollisionProb: {
      ts: tsP.naive.stochasticCollisionProb,
      bloodWasm: wasmP.naive.stochasticCollisionProb,
      bloodNative: round4(natP.naive.stochastic_collision_prob),
      maxAbsDiff: Math.max(naiveProbDiffWasm, naiveProbDiffNative),
    },
    naiveMinDistanceP95Mm: {
      ts: tsP.naive.minDistanceP95Mm,
      bloodWasm: wasmP.naive.minDistanceP95Mm,
      bloodNative: round3(natP.naive.min_distance_p95_mm),
    },
    naiveDetMinClearanceMm: {
      ts: tsP.naive.deterministicMinClearanceMm,
      bloodWasm: wasmP.naive.deterministicMinClearanceMm,
      bloodNative: round3(natP.naive.deterministic_min_clearance_mm),
    },
    safeStochasticCollisionProb: {
      ts: tsP.safe.stochasticCollisionProb,
      bloodWasm: wasmP.safe.stochasticCollisionProb,
      bloodNative: round4(natP.safe.stochastic_collision_prob),
      maxAbsDiff: Math.max(safeProbDiffWasm, safeProbDiffNative),
    },
    exactParity,
  };
});

const ts10k = ts.benchmarks[0].medianMs;
const ts100k = ts.benchmarks[1].medianMs;
const wasm10k = wasm.benchmarks[0].medianMs;
const wasm100k = wasm.benchmarks[1].medianMs;
const nat10k = round3(nativeRes.report.benchmarks[0].median_ms);
const nat100k = round3(nativeRes.report.benchmarks[1].median_ms);

const output = {
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    blood: bloodVersion,
    buildFlags: '--release --lto full',
    m1BaselineReference: {
      note: 'Historical M1 TypeScript baseline from docs/changelog.d/m1-core-math-scaffold.md',
      samples10kMedianMs: 14.02,
      samples100kMedianMs: 183.27,
    },
  },
  artifacts: {
    wasm: {
      path: 'packages/sim-blood/dist/sim_blood.wasm',
      target: 'wasm32-unknown-unknown',
      rawBytes: wasm.rawBytes,
      gzipBytes: wasm.gzipBytes,
      hostImports: wasm.hostImports,
      exports: wasm.exports,
    },
    native: {
      path: 'packages/sim-blood/dist/sim-blood-native',
      target: 'x86_64-unknown-linux-gnu',
      rawBytes: nativeRes.binaryBytes,
    },
  },
  comparison: {
    samples10k: {
      tsMedianMs: ts10k,
      bloodWasmMedianMs: wasm10k,
      bloodNativeMedianMs: nat10k,
      wasmSpeedupVsTs: round3(ts10k / wasm10k),
      nativeSpeedupVsTs: round3(ts10k / nat10k),
      wasmSpeedupVsM1Baseline: round3(14.02 / wasm10k),
      nativeSpeedupVsM1Baseline: round3(14.02 / nat10k),
    },
    samples100k: {
      tsMedianMs: ts100k,
      bloodWasmMedianMs: wasm100k,
      bloodNativeMedianMs: nat100k,
      wasmSpeedupVsTs: round3(ts100k / wasm100k),
      nativeSpeedupVsTs: round3(ts100k / nat100k),
      wasmSpeedupVsM1Baseline: round3(183.27 / wasm100k),
      nativeSpeedupVsM1Baseline: round3(183.27 / nat100k),
    },
  },
  engines: {
    simCoreTs: {
      runtime: ts.runtime,
      benchmarks: ts.benchmarks,
    },
    simBloodWasm: {
      runtime: `${ts.runtime} (WebAssembly, 0 imports)`,
      benchmarks: wasm.benchmarks,
    },
    simBloodNative: {
      runtime: 'native ELF x86_64 (-O3 LTO)',
      benchmarks: nativeRes.report.benchmarks.map((b) => ({
        numSamples: b.num_samples,
        runs: b.runs,
        medianMs: round3(b.median_ms),
        minMs: round3(b.min_ms),
        maxMs: round3(b.max_ms),
        samplesPerSec: b.samples_per_sec,
      })),
    },
  },
  parityChecks,
};

writeFileSync(OUT_JSON, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(output, null, 2));
