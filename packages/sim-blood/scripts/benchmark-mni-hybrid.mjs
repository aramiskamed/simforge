#!/usr/bin/env node
/**
 * Stage 2 Hybrid MNI152 3D SDF Grid + 36 Analytical Vascular/Tract Chains Benchmark
 *
 * Head-to-head comparison & exact numerical parity verification across:
 *   1. @simforge/sim-core-ts (Node.js V8 TypeScript, Float64Array/Int16Array SoA)
 *   2. packages/sim-blood WASM32 (Blood v0.0.30 -> wasm32-unknown-unknown --release --lto full)
 *   3. packages/sim-blood Native (Blood v0.0.30 -> x86_64 ELF --release --lto full)
 *
 * Evaluates BOTH:
 *   - Risky Trans-Sylvian MNI152 corridor:   [64, 8, -2] -> [38, 12, 10] (det safe, ~58.6% stochastic)
 *   - Safe Superior Frontal MNI152 corridor: [24, 58, 28] -> [32, 24, 22] (det safe, < 0.1% stochastic)
 *   - Ghost Physics ablation (vessels off):  [64, 8, -2] -> [38, 12, 10], activeMask = 0x1E
 * at 10,000 and 100,000 Monte Carlo samples, writing benchmark-mni-hybrid.json.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_BLOOD = resolve(HERE, '..');
const REPO_ROOT = resolve(PKG_BLOOD, '../..');
const PKG_TS = resolve(PKG_BLOOD, '../sim-core-ts');
const WASM_PATH = join(PKG_BLOOD, 'dist', 'sim_blood.wasm');
const NATIVE_PATH = join(PKG_BLOOD, 'dist', 'sim-blood-native');
const SDF_BIN_PATH = join(REPO_ROOT, 'apps/web/public/anatomy/mni152_sdf_grid.bin');
const MANIFEST_PATH = join(REPO_ROOT, 'apps/web/public/anatomy/mni152_atlas_manifest.json');
const OUT_JSON = join(PKG_BLOOD, 'benchmark-mni-hybrid.json');

const RISKY = { entry: [64.0, 8.0, -2.0], target: [38.0, 12.0, 10.0] };
const SAFE = { entry: [24.0, 58.0, 28.0], target: [32.0, 24.0, 22.0] };

const PARITY_SCENARIOS = [
  { id: 'mni152_trans_sylvian_risky_10k', ...RISKY, numSamples: 10000, seed: 42, activeMask: 0x1f },
  { id: 'mni152_trans_sylvian_risky_100k', ...RISKY, numSamples: 100000, seed: 42, activeMask: 0x1f },
  { id: 'mni152_trans_sylvian_ghost_no_vessels_10k', ...RISKY, numSamples: 10000, seed: 42, activeMask: 0x1e },
  { id: 'mni152_superior_frontal_safe_10k', ...SAFE, numSamples: 10000, seed: 42, activeMask: 0x1f },
  { id: 'mni152_superior_frontal_safe_100k', ...SAFE, numSamples: 100000, seed: 42, activeMask: 0x1f },
];

function round3(n) {
  return Number(n.toFixed(3));
}
function round4(n) {
  return Number(n.toFixed(4));
}
function round6(n) {
  return Number(n.toFixed(6));
}

function getBloodVersion() {
  const env = { ...process.env, PATH: `${process.env.HOME}/.blood/bin:${process.env.PATH}` };
  return execFileSync('blood', ['--version'], { env, encoding: 'utf8' }).trim();
}

function loadSdfAndChainsForHost() {
  const sdfBuf = readFileSync(SDF_BIN_PATH);
  const dv = new DataView(sdfBuf.buffer, sdfBuf.byteOffset, sdfBuf.byteLength);
  const nx = dv.getUint32(8, true);
  const ny = dv.getUint32(12, true);
  const nz = dv.getUint32(16, true);
  const ox = dv.getFloat32(20, true);
  const oy = dv.getFloat32(24, true);
  const oz = dv.getFloat32(28, true);
  const spacing = dv.getFloat32(32, true);
  const scale = dv.getFloat32(36, true);
  const totalInt16 = nx * ny * nz * 3;
  const rawInt16 = new Int16Array(
    sdfBuf.buffer.slice(sdfBuf.byteOffset + 40, sdfBuf.byteOffset + 40 + totalInt16 * 2),
  );
  const gridMeta = new Float64Array([nx, ny, nz, ox, oy, oz, spacing, scale]);

  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  let segCount = 0;
  for (const chain of manifest.analyticalChains) segCount += chain.segments.length;
  const capGeom = new Float64Array(segCount * 8);
  const capCat = new Uint8Array(segCount);
  let idx = 0;
  for (const chain of manifest.analyticalChains) {
    const cat = chain.category === 'tract' ? 1 : 0;
    for (const seg of chain.segments) {
      const dx = seg.b[0] - seg.a[0];
      const dy = seg.b[1] - seg.a[1];
      const dz = seg.b[2] - seg.a[2];
      const dot = dx * dx + dy * dy + dz * dz;
      const off = idx * 8;
      capGeom[off] = seg.a[0];
      capGeom[off + 1] = seg.a[1];
      capGeom[off + 2] = seg.a[2];
      capGeom[off + 3] = dx;
      capGeom[off + 4] = dy;
      capGeom[off + 5] = dz;
      capGeom[off + 6] = dot > 1e-12 ? 1.0 / dot : 0.0;
      capGeom[off + 7] = seg.radiusMm;
      capCat[idx] = cat;
      idx++;
    }
  }
  return { nx, ny, nz, ox, oy, oz, spacing, scale, totalInt16, rawInt16, gridMeta, segCount, capGeom, capCat };
}

function runTsBenchmark() {
  const tsScript = `
    import { readFileSync } from "node:fs";
    import { parseMniSdfGrid, packMniAnalyticalChains, runHybridMniMonteCarlo, MNI_LAYER_ALL } from "./src/index.ts";

    const grid = parseMniSdfGrid(readFileSync(${JSON.stringify(SDF_BIN_PATH)}));
    const chains = packMniAnalyticalChains();

    const RISKY = { entry: [64.0, 8.0, -2.0] as const, target: [38.0, 12.0, 10.0] as const };
    const SAFE = { entry: [24.0, 58.0, 28.0] as const, target: [32.0, 24.0, 22.0] as const };
    const SCENARIOS = ${JSON.stringify(PARITY_SCENARIOS)};

    function runOnce(entry: readonly [number, number, number], target: readonly [number, number, number], numSamples: number, seed: number, activeMask: number) {
      return runHybridMniMonteCarlo(grid, {
        entry,
        target,
        numSamples,
        sigmaEntryMm: 1.5,
        sigmaAngleDeg: 1.0,
        brainShiftMeanMm: 5.0,
        brainShiftVector: [0.0, -1.0, 0.0],
        cannulaRadiusMm: 1.5,
        safetyMarginMm: 1.0,
        seed,
        activeMask,
        chains,
      });
    }

    function bench(corridor: typeof RISKY, numSamples: number, runs: number) {
      for (let w = 0; w < 2; w++) runOnce(corridor.entry, corridor.target, 1000, 42 + w, MNI_LAYER_ALL);
      const times: number[] = [];
      for (let i = 0; i < runs; i++) {
        const res = runOnce(corridor.entry, corridor.target, numSamples, 42 + i, MNI_LAYER_ALL);
        times.push(res.elapsedMs);
      }
      times.sort((a, b) => a - b);
      const medianMs = times[Math.floor(times.length / 2)]!;
      return {
        numSamples,
        runs,
        medianMs: Number(medianMs.toFixed(3)),
        minMs: Number(times[0]!.toFixed(3)),
        maxMs: Number(times[times.length - 1]!.toFixed(3)),
        samplesPerSec: Math.round((numSamples / medianMs) * 1000),
      };
    }

    const benchmarksRisky = [bench(RISKY, 10000, 5), bench(RISKY, 100000, 3)];
    const benchmarksSafe = [bench(SAFE, 10000, 5), bench(SAFE, 100000, 3)];
    const corridors = SCENARIOS.map((sc: any) => {
      const r = runOnce(sc.entry, sc.target, sc.numSamples, sc.seed, sc.activeMask);
      return { corridorId: sc.id, numSamples: sc.numSamples, seed: sc.seed, activeMask: sc.activeMask, ...r };
    });

    console.log(JSON.stringify({
      runtime: \`Node \${process.version} (\${process.platform}-\${process.arch})\`,
      segmentCount: chains.count,
      benchmarksRisky,
      benchmarksSafe,
      corridors,
    }));
  `;

  const tsxBin = join(REPO_ROOT, 'node_modules/.bin/tsx');
  const raw = execFileSync(tsxBin, ['-e', tsScript], {
    cwd: PKG_TS,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const start = raw.indexOf('{');
  if (start === -1) throw new Error(`Unexpected TS hybrid bench output:\n${raw}`);
  return JSON.parse(raw.slice(start));
}

function runWasmBenchmark(hostData) {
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

  // Allocate all WASM linear memory scratch buffers BEFORE creating TypedArray views
  // (blood_alloc may call memory.grow, detaching any earlier ArrayBuffer views).
  const sdfBytesLen = hostData.rawInt16.byteLength;
  const metaBytesLen = hostData.gridMeta.byteLength;
  const capGeomBytesLen = hostData.capGeom.byteLength;
  const capCatBytesLen = hostData.capCat.byteLength;
  const outBytesLen = 10 * 8;

  const sdfPtr = e.blood_alloc(sdfBytesLen, 16) >>> 0;
  const metaPtr = e.blood_alloc(metaBytesLen, 16) >>> 0;
  const capGeomPtr = e.blood_alloc(capGeomBytesLen, 16) >>> 0;
  const capCatPtr = e.blood_alloc(capCatBytesLen, 16) >>> 0;
  const outPtr = e.blood_alloc(outBytesLen, 16) >>> 0;

  if (!sdfPtr || !metaPtr || !capGeomPtr || !capCatPtr || !outPtr) {
    throw new Error('blood_alloc failed for MNI hybrid WASM buffers');
  }

  // Copy SDF grid + header + analytical chains into linear memory ONCE
  new Int16Array(e.memory.buffer, sdfPtr, hostData.totalInt16).set(hostData.rawInt16);
  new Float64Array(e.memory.buffer, metaPtr, 8).set(hostData.gridMeta);
  new Float64Array(e.memory.buffer, capGeomPtr, hostData.segCount * 8).set(hostData.capGeom);
  new Uint8Array(e.memory.buffer, capCatPtr, hostData.segCount).set(hostData.capCat);

  const callHybrid = (entry, target, numSamples, seed, activeMask) => {
    const t0 = performance.now();
    const collisionCount =
      e.sim_blood_eval_mni_hybrid(
        entry[0], entry[1], entry[2],
        target[0], target[1], target[2],
        numSamples,
        1.5, 1.0, 5.0,
        0.0, -1.0, 0.0,
        1.5, 1.0,
        seed, activeMask,
        sdfPtr, hostData.totalInt16,
        metaPtr, 8,
        capGeomPtr, hostData.segCount * 8,
        capCatPtr, hostData.segCount,
        outPtr, 10,
      ) >>> 0;
    const elapsedMs = performance.now() - t0;
    // Refresh view in case kernel Vec allocations grew WASM memory
    const view = new Float64Array(e.memory.buffer, outPtr, 10);
    return {
      collisionCount,
      collisionProbTotal: view[0],
      vesselProb: view[1],
      tractProb: view[2],
      ventricleProb: view[3],
      deepCriticalProb: view[4],
      skullProb: view[5],
      minDistanceP95Mm: view[6],
      detCollision: view[7] !== 0,
      detMinClearanceMm: view[8],
      pathLengthMm: view[9],
      elapsedMs,
    };
  };

  function bench(corridor, numSamples, runs) {
    for (let w = 0; w < 2; w++) callHybrid(corridor.entry, corridor.target, 1000, 42 + w, 0x1f);
    const times = [];
    for (let i = 0; i < runs; i++) {
      const r = callHybrid(corridor.entry, corridor.target, numSamples, 42 + i, 0x1f);
      times.push(r.elapsedMs);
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

  const benchmarksRisky = [bench(RISKY, 10000, 5), bench(RISKY, 100000, 3)];
  const benchmarksSafe = [bench(SAFE, 10000, 5), bench(SAFE, 100000, 3)];

  const corridors = PARITY_SCENARIOS.map((sc) => {
    const r = callHybrid(sc.entry, sc.target, sc.numSamples, sc.seed, sc.activeMask);
    return {
      corridorId: sc.id,
      numSamples: sc.numSamples,
      seed: sc.seed,
      activeMask: sc.activeMask,
      ...r,
    };
  });

  e.blood_free(outPtr, outBytesLen);
  e.blood_free(capCatPtr, capCatBytesLen);
  e.blood_free(capGeomPtr, capGeomBytesLen);
  e.blood_free(metaPtr, metaBytesLen);
  e.blood_free(sdfPtr, sdfBytesLen);

  return {
    rawBytes: wasmBytes.length,
    gzipBytes,
    hostImports: imports.length,
    exports: exportsList,
    wasmRootTag: `0x${rootTag}`,
    benchmarksRisky,
    benchmarksSafe,
    corridors,
  };
}

function runNativeBenchmark() {
  const raw = execFileSync(NATIVE_PATH, ['--mni-hybrid', SDF_BIN_PATH, MANIFEST_PATH], {
    encoding: 'utf8',
  });
  const stat = statSync(NATIVE_PATH);
  return {
    binaryBytes: stat.size,
    report: JSON.parse(raw),
  };
}

const bloodVersion = getBloodVersion();
const hostData = loadSdfAndChainsForHost();
const ts = runTsBenchmark();
const wasm = runWasmBenchmark(hostData);
const nativeRes = runNativeBenchmark();

// Verify EXACT numerical parity across TypeScript, Blood WASM32, and Blood Native
const parityChecks = ts.corridors.map((tsC, idx) => {
  const wC = wasm.corridors[idx];
  const nC = nativeRes.report.corridors[idx];

  const countMatchWasm = tsC.collisionCount === wC.collisionCount;
  const countMatchNative = tsC.collisionCount === nC.collision_count;
  const maxProbDiff = Math.max(
    Math.abs(tsC.collisionProbTotal - wC.collisionProbTotal),
    Math.abs(tsC.collisionProbTotal - nC.collision_prob_total),
    Math.abs(tsC.vesselProb - wC.vesselProb),
    Math.abs(tsC.vesselProb - nC.vessel_prob),
    Math.abs(tsC.tractProb - wC.tractProb),
    Math.abs(tsC.tractProb - nC.tract_prob),
    Math.abs(tsC.ventricleProb - wC.ventricleProb),
    Math.abs(tsC.ventricleProb - nC.ventricle_prob),
    Math.abs(tsC.deepCriticalProb - wC.deepCriticalProb),
    Math.abs(tsC.deepCriticalProb - nC.deep_critical_prob),
    Math.abs(tsC.skullProb - wC.skullProb),
    Math.abs(tsC.skullProb - nC.skull_prob),
  );
  const maxP95DiffMm = Math.max(
    Math.abs(tsC.minDistanceP95Mm - wC.minDistanceP95Mm),
    Math.abs(tsC.minDistanceP95Mm - nC.min_distance_p95_mm),
  );
  const maxDetClearanceDiffMm = Math.max(
    Math.abs(tsC.detMinClearanceMm - wC.detMinClearanceMm),
    Math.abs(tsC.detMinClearanceMm - nC.det_min_clearance_mm),
  );
  const detCollisionMatch =
    tsC.detCollision === wC.detCollision && tsC.detCollision === nC.det_collision;

  const exactParity =
    countMatchWasm &&
    countMatchNative &&
    detCollisionMatch &&
    maxProbDiff <= 1e-12 &&
    maxP95DiffMm <= 1e-6 &&
    maxDetClearanceDiffMm <= 1e-6;

  if (!exactParity) {
    throw new Error(
      `Parity mismatch on ${tsC.corridorId}!\n` +
        `TS=${JSON.stringify(tsC)}\nWASM=${JSON.stringify(wC)}\nNATIVE=${JSON.stringify(nC)}`,
    );
  }

  return {
    corridorId: tsC.corridorId,
    numSamples: tsC.numSamples,
    seed: tsC.seed,
    activeMask: `0x${tsC.activeMask.toString(16).toUpperCase()}`,
    collisionCount: {
      ts: tsC.collisionCount,
      bloodWasm: wC.collisionCount,
      bloodNative: nC.collision_count,
    },
    collisionProbTotal: {
      ts: round4(tsC.collisionProbTotal),
      bloodWasm: round4(wC.collisionProbTotal),
      bloodNative: round4(nC.collision_prob_total),
    },
    categoryProbs: {
      vessel: round4(tsC.vesselProb),
      tract: round4(tsC.tractProb),
      ventricle: round4(tsC.ventricleProb),
      deepCritical: round4(tsC.deepCriticalProb),
      skull: round4(tsC.skullProb),
    },
    minDistanceP95Mm: {
      ts: round4(tsC.minDistanceP95Mm),
      bloodWasm: round4(wC.minDistanceP95Mm),
      bloodNative: round4(nC.min_distance_p95_mm),
      maxAbsDiffMm: round6(maxP95DiffMm),
    },
    detCollision: tsC.detCollision,
    detMinClearanceMm: {
      ts: round4(tsC.detMinClearanceMm),
      bloodWasm: round4(wC.detMinClearanceMm),
      bloodNative: round4(nC.det_min_clearance_mm),
      maxAbsDiffMm: round6(maxDetClearanceDiffMm),
    },
    pathLengthMm: round3(tsC.pathLengthMm),
    maxProbAbsDiff: maxProbDiff,
    exactParity,
  };
});

function summarizeComparison(tsRows, wasmRows, natRows) {
  const ts10 = tsRows[0].medianMs;
  const w10 = wasmRows[0].medianMs;
  const n10 = round3(natRows[0].median_ms);
  const ts100 = tsRows[1].medianMs;
  const w100 = wasmRows[1].medianMs;
  const n100 = round3(natRows[1].median_ms);
  return {
    samples10k: {
      tsMedianMs: ts10,
      bloodWasmMedianMs: w10,
      bloodNativeMedianMs: n10,
      wasmSpeedupVsTs: round3(ts10 / w10),
      nativeSpeedupVsTs: round3(ts10 / n10),
    },
    samples100k: {
      tsMedianMs: ts100,
      bloodWasmMedianMs: w100,
      bloodNativeMedianMs: n100,
      wasmSpeedupVsTs: round3(ts100 / w100),
      nativeSpeedupVsTs: round3(ts100 / n100),
    },
  };
}

const output = {
  generatedAt: new Date().toISOString(),
  atlas: {
    sdfGridFile: 'apps/web/public/anatomy/mni152_sdf_grid.bin',
    dims: [hostData.nx, hostData.ny, hostData.nz],
    originSim3D: [hostData.ox, hostData.oy, hostData.oz],
    spacingMm: hostData.spacing,
    scaleMmPerUnit: hostData.scale,
    channels: ['ventricles', 'brainstem_and_deep_nuclei', 'skull_inner_vault_margin'],
    analyticalChains: 36,
    analyticalSegments: hostData.segCount,
  },
  corridorDefinitions: {
    riskyTransSylvian: RISKY,
    safeSuperiorFrontal: SAFE,
    perturbationParams: {
      sigmaEntryMm: 1.5,
      sigmaAngleDeg: 1.0,
      brainShiftMeanMm: 5.0,
      brainShiftVector: [0.0, -1.0, 0.0],
      cannulaRadiusMm: 1.5,
      safetyMarginMm: 1.0,
      seed: 42,
    },
  },
  environment: {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    blood: bloodVersion,
    buildFlags: '--release --lto full',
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
    riskyTransSylvian: summarizeComparison(
      ts.benchmarksRisky,
      wasm.benchmarksRisky,
      nativeRes.report.benchmarks_risky,
    ),
    safeSuperiorFrontal: summarizeComparison(
      ts.benchmarksSafe,
      wasm.benchmarksSafe,
      nativeRes.report.benchmarks_safe,
    ),
  },
  engines: {
    simCoreTs: {
      runtime: ts.runtime,
      benchmarksRisky: ts.benchmarksRisky,
      benchmarksSafe: ts.benchmarksSafe,
    },
    simBloodWasm: {
      runtime: `${ts.runtime} (WebAssembly, 0 imports)`,
      benchmarksRisky: wasm.benchmarksRisky,
      benchmarksSafe: wasm.benchmarksSafe,
    },
    simBloodNative: {
      runtime: 'native ELF x86_64 (-O3 LTO)',
      benchmarksRisky: nativeRes.report.benchmarks_risky.map((b) => ({
        numSamples: b.num_samples,
        runs: b.runs,
        medianMs: round3(b.median_ms),
        minMs: round3(b.min_ms),
        maxMs: round3(b.max_ms),
        samplesPerSec: b.samples_per_sec,
      })),
      benchmarksSafe: nativeRes.report.benchmarks_safe.map((b) => ({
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
