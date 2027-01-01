#!/usr/bin/env node
/**
 * Stage 3 Dual-Language XPBD Monro-Kellie Cranial Biomechanics Benchmark & Parity Suite
 *
 * Head-to-head comparison & IEEE-754 parity verification across:
 *   1. @simforge/sim-core-ts (Node.js V8 TypeScript)
 *   2. packages/sim-blood WASM32 (Blood v0.0.30 -> wasm32-unknown-unknown --release --lto full)
 *   3. packages/sim-blood Native (Blood v0.0.30 -> x86_64 ELF --release --lto full)
 *
 * Evaluates all 6 canonical surgical head positions + Ghost Physics ablations (Skull ON vs OFF,
 * Dura ON vs OFF, CSF ON vs OFF) and benchmarks 1,000 XPBD solves (7 runs), writing
 * packages/sim-blood/benchmark-biomech.json.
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
const OUT_JSON = join(PKG_BLOOD, 'benchmark-biomech.json');

const BIOMECH_PHYS_SKULL = 0x01;
const BIOMECH_PHYS_DURA = 0x02;
const BIOMECH_PHYS_CSF = 0x04;
const BIOMECH_PHYS_ALL = 0x1f;

const SCENARIOS = [
  { id: 'supine', headPitchDeg: 0.0, headRollDeg: 0.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'sitting', headPitchDeg: 90.0, headRollDeg: 0.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'prone', headPitchDeg: 0.0, headRollDeg: 180.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'lateral-right-down', headPitchDeg: 0.0, headRollDeg: 90.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'lateral-left-down', headPitchDeg: 0.0, headRollDeg: -90.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'park-bench-3quarter', headPitchDeg: 20.0, headRollDeg: -60.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
  { id: 'ghost-skull-off-right-lateral', headPitchDeg: 0.0, headRollDeg: 90.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_SKULL },
  { id: 'ghost-dura-off-right-lateral', headPitchDeg: 0.0, headRollDeg: 90.0, csfDrainageFraction: 0.35, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_DURA },
  { id: 'ghost-csf-off-supine-0pct', headPitchDeg: 0.0, headRollDeg: 0.0, csfDrainageFraction: 0.0, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_CSF },
  { id: 'baseline-supine-0pct-csf', headPitchDeg: 0.0, headRollDeg: 0.0, csfDrainageFraction: 0.0, parenchymaStiffnessKpa: 1.8, physicsMask: BIOMECH_PHYS_ALL },
];

const BENCH_CASES = [
  { pitch: 0.0, roll: 0.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 90.0, roll: 0.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 0.0, roll: 180.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 0.0, roll: 90.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 0.0, roll: -90.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 20.0, roll: -60.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 0.0, roll: 90.0, mask: BIOMECH_PHYS_ALL },
  { pitch: 0.0, roll: 90.0, mask: BIOMECH_PHYS_ALL ^ BIOMECH_PHYS_SKULL },
];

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
  const tsScript = `
    import { solveCranialBiomechanics } from "./src/index.ts";

    const SCENARIOS = ${JSON.stringify(SCENARIOS)};
    const BENCH_CASES = ${JSON.stringify(BENCH_CASES)};

    // Warmup
    for (let w = 0; w < 64; w++) {
      const c = BENCH_CASES[w % 8]!;
      solveCranialBiomechanics({
        headPitchDeg: c.pitch,
        headRollDeg: c.roll,
        csfDrainageFraction: 0.35,
        parenchymaStiffnessKpa: 1.8,
        physicsMask: c.mask,
      });
    }

    const runs = 7;
    const solves = 1000;
    const times: number[] = [];
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      let acc = 0;
      for (let k = 0; k < solves; k++) {
        const c = BENCH_CASES[k % 8]!;
        const res = solveCranialBiomechanics({
          headPitchDeg: c.pitch,
          headRollDeg: c.roll,
          csfDrainageFraction: 0.35,
          parenchymaStiffnessKpa: 1.8,
          physicsMask: c.mask,
        });
        acc += res.meanDisplacementMm;
      }
      const elapsed = performance.now() - t0;
      if (acc >= 0) times.push(elapsed);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)]!;

    const scenarios = SCENARIOS.map((sc: any) => {
      const r = solveCranialBiomechanics(sc);
      return { id: sc.id, ...r };
    });

    console.log(JSON.stringify({
      runtime: \`Node \${process.version} (\${process.platform}-\${process.arch})\`,
      benchmark1000Solves: {
        solves,
        runs,
        medianMs: Number(medianMs.toFixed(3)),
        minMs: Number(times[0]!.toFixed(3)),
        maxMs: Number(times[times.length - 1]!.toFixed(3)),
        solvesPerSec: Math.round((solves / medianMs) * 1000),
      },
      scenarios,
    }));
  `;

  const tsxBin = join(REPO_ROOT, 'node_modules/.bin/tsx');
  const raw = execFileSync(tsxBin, ['-e', tsScript], {
    cwd: PKG_TS,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const start = raw.indexOf('{');
  if (start === -1) throw new Error(`Unexpected TS biomech bench output:\n${raw}`);
  return JSON.parse(raw.slice(start));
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

  const metricsBytes = 18 * 8;
  const dispBytes = 108 * 8;
  const metricsPtr = e.blood_alloc(metricsBytes, 16) >>> 0;
  const dispPtr = e.blood_alloc(dispBytes, 16) >>> 0;
  if (!metricsPtr || !dispPtr) {
    throw new Error('blood_alloc failed for biomech WASM buffers');
  }

  const callSolve = (pitch, roll, csfDrain, stiff, mask) => {
    const rc =
      e.sim_blood_solve_biomech(
        pitch,
        roll,
        csfDrain,
        stiff,
        mask,
        metricsPtr,
        18,
        dispPtr,
        108,
      ) >>> 0;
    if (rc !== 1) throw new Error(`sim_blood_solve_biomech returned ${rc}, expected 1`);
    const mv = new Float64Array(e.memory.buffer, metricsPtr, 18);
    const dv = new Float64Array(e.memory.buffer, dispPtr, 108);
    return {
      bulkShiftVectorMm: [mv[0], mv[1], mv[2]],
      maxDisplacementMm: mv[3],
      meanDisplacementMm: mv[4],
      midlineShiftMm: mv[5],
      subfalcineRiskPct: mv[6],
      uncalNotchClearanceMm: mv[7],
      uncalRiskPct: mv[8],
      tonsillarDescentMm: mv[9],
      tonsillarRiskPct: mv[10],
      maxVascularKinkDeg: mv[11],
      vesselOcclusionRiskPct: mv[12],
      maxNerveStrainPct: mv[13],
      csfCisternEffacementPct: mv[14],
      monroKellieComplianceIndex: mv[15],
      mostStrainedVesselIndex: Math.round(mv[16]),
      mostStrainedNerveIndex: Math.round(mv[17]),
      nodeDisplacements: Array.from(dv),
    };
  };

  // Warmup
  for (let w = 0; w < 64; w++) {
    const c = BENCH_CASES[w % 8];
    e.sim_blood_solve_biomech(c.pitch, c.roll, 0.35, 1.8, c.mask, metricsPtr, 18, dispPtr, 108);
  }

  const runs = 7;
  const solves = 1000;
  const times = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    let acc = 0;
    for (let k = 0; k < solves; k++) {
      const c = BENCH_CASES[k % 8];
      const rc = e.sim_blood_solve_biomech(
        c.pitch,
        c.roll,
        0.35,
        1.8,
        c.mask,
        metricsPtr,
        18,
        dispPtr,
        108,
      );
      acc += rc;
    }
    const elapsed = performance.now() - t0;
    if (acc === solves) times.push(elapsed);
  }
  times.sort((a, b) => a - b);
  const medianMs = times[Math.floor(times.length / 2)];

  const scenarios = SCENARIOS.map((sc) => ({
    id: sc.id,
    ...callSolve(
      sc.headPitchDeg,
      sc.headRollDeg,
      sc.csfDrainageFraction,
      sc.parenchymaStiffnessKpa,
      sc.physicsMask,
    ),
  }));

  e.blood_free(dispPtr, dispBytes);
  e.blood_free(metricsPtr, metricsBytes);

  return {
    rawBytes: wasmBytes.length,
    gzipBytes,
    hostImports: imports.length,
    exports: exportsList,
    wasmRootTag: `0x${rootTag}`,
    benchmark1000Solves: {
      solves,
      runs,
      medianMs: round3(medianMs),
      minMs: round3(times[0]),
      maxMs: round3(times[times.length - 1]),
      solvesPerSec: Math.round((solves / medianMs) * 1000),
    },
    scenarios,
  };
}

function runNativeBenchmark() {
  const raw = execFileSync(NATIVE_PATH, ['--biomech'], { encoding: 'utf8' });
  const stat = statSync(NATIVE_PATH);
  return {
    binaryBytes: stat.size,
    report: JSON.parse(raw),
  };
}

const bloodVersion = getBloodVersion();
const ts = runTsBenchmark();
const wasm = runWasmBenchmark();
const nativeRes = runNativeBenchmark();

let globalMaxMetricAbsDiff = 0;
let globalMaxDispAbsDiff = 0;

const parityChecks = ts.scenarios.map((tsS, idx) => {
  const wS = wasm.scenarios[idx];
  const nS = nativeRes.report.scenarios[idx];

  const metricPairs = [
    ['bulkShiftX', tsS.bulkShiftVectorMm[0], wS.bulkShiftVectorMm[0], nS.bulk_shift_x_mm],
    ['bulkShiftY', tsS.bulkShiftVectorMm[1], wS.bulkShiftVectorMm[1], nS.bulk_shift_y_mm],
    ['bulkShiftZ', tsS.bulkShiftVectorMm[2], wS.bulkShiftVectorMm[2], nS.bulk_shift_z_mm],
    ['maxDisp', tsS.maxDisplacementMm, wS.maxDisplacementMm, nS.max_displacement_mm],
    ['meanDisp', tsS.meanDisplacementMm, wS.meanDisplacementMm, nS.mean_displacement_mm],
    ['midlineShift', tsS.midlineShiftMm, wS.midlineShiftMm, nS.midline_shift_mm],
    ['subfalcineRisk', tsS.subfalcineRiskPct, wS.subfalcineRiskPct, nS.subfalcine_risk_pct],
    ['uncalClearance', tsS.uncalNotchClearanceMm, wS.uncalNotchClearanceMm, nS.uncal_notch_clearance_mm],
    ['uncalRisk', tsS.uncalRiskPct, wS.uncalRiskPct, nS.uncal_risk_pct],
    ['tonsillarDescent', tsS.tonsillarDescentMm, wS.tonsillarDescentMm, nS.tonsillar_descent_mm],
    ['tonsillarRisk', tsS.tonsillarRiskPct, wS.tonsillarRiskPct, nS.tonsillar_risk_pct],
    ['maxKinkDeg', tsS.maxVascularKinkDeg, wS.maxVascularKinkDeg, nS.max_vascular_kink_deg],
    ['vesselRisk', tsS.vesselOcclusionRiskPct, wS.vesselOcclusionRiskPct, nS.vessel_occlusion_risk_pct],
    ['maxNerveStrain', tsS.maxNerveStrainPct, wS.maxNerveStrainPct, nS.max_nerve_strain_pct],
    ['csfEffacement', tsS.csfCisternEffacementPct, wS.csfCisternEffacementPct, nS.csf_cistern_effacement_pct],
    ['complianceIndex', tsS.monroKellieComplianceIndex, wS.monroKellieComplianceIndex, nS.monro_kellie_compliance_index],
  ];

  let maxMetricDiff = 0;
  for (const [, a, b, c] of metricPairs) {
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxMetricDiff) maxMetricDiff = d;
  }

  let maxDispDiff = 0;
  for (let i = 0; i < 108; i++) {
    const a = tsS.nodeDisplacements[i];
    const b = wS.nodeDisplacements[i];
    const c = nS.displacements[i];
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxDispDiff) maxDispDiff = d;
  }

  const vesselIdxMatch =
    tsS.mostStrainedVesselIndex === wS.mostStrainedVesselIndex &&
    tsS.mostStrainedVesselIndex === nS.most_strained_vessel_index;
  const nerveIdxMatch =
    tsS.mostStrainedNerveIndex === wS.mostStrainedNerveIndex &&
    tsS.mostStrainedNerveIndex === nS.most_strained_nerve_index;

  if (maxMetricDiff > globalMaxMetricAbsDiff) globalMaxMetricAbsDiff = maxMetricDiff;
  if (maxDispDiff > globalMaxDispAbsDiff) globalMaxDispAbsDiff = maxDispDiff;

  const exactParity =
    maxMetricDiff < 1e-6 && maxDispDiff < 1e-6 && vesselIdxMatch && nerveIdxMatch;
  if (!exactParity) {
    throw new Error(
      `Parity mismatch on ${tsS.id}: maxMetricDiff=${maxMetricDiff}, maxDispDiff=${maxDispDiff}, vesselIdxMatch=${vesselIdxMatch}, nerveIdxMatch=${nerveIdxMatch}`,
    );
  }

  return {
    id: tsS.id,
    physicsMask: `0x${SCENARIOS[idx].physicsMask.toString(16).toUpperCase()}`,
    bulkShiftVectorMm: tsS.bulkShiftVectorMm.map(round4),
    meanDisplacementMm: round4(tsS.meanDisplacementMm),
    maxDisplacementMm: round4(tsS.maxDisplacementMm),
    midlineShiftMm: round4(tsS.midlineShiftMm),
    subfalcineRiskPct: round3(tsS.subfalcineRiskPct),
    uncalNotchClearanceMm: round4(tsS.uncalNotchClearanceMm),
    uncalRiskPct: round3(tsS.uncalRiskPct),
    tonsillarDescentMm: round4(tsS.tonsillarDescentMm),
    tonsillarRiskPct: round3(tsS.tonsillarRiskPct),
    maxVascularKinkDeg: round3(tsS.maxVascularKinkDeg),
    vesselOcclusionRiskPct: round3(tsS.vesselOcclusionRiskPct),
    mostStrainedVesselLabel: tsS.mostStrainedVesselLabel,
    maxNerveStrainPct: round3(tsS.maxNerveStrainPct),
    mostStrainedNerveLabel: tsS.mostStrainedNerveLabel,
    csfCisternEffacementPct: round3(tsS.csfCisternEffacementPct),
    monroKellieComplianceIndex: round3(tsS.monroKellieComplianceIndex),
    maxMetricAbsDiff: maxMetricDiff,
    maxDispAbsDiff: maxDispDiff,
    exactParity,
  };
});

const tsMed = ts.benchmark1000Solves.medianMs;
const wasmMed = wasm.benchmark1000Solves.medianMs;
const nativeMed = round3(nativeRes.report.benchmark_1000_solves.median_ms);

const rightLatOn = parityChecks.find((p) => p.id === 'lateral-right-down');
const rightLatNoSkull = parityChecks.find((p) => p.id === 'ghost-skull-off-right-lateral');

const output = {
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    blood: bloodVersion,
    buildFlags: '--release --lto full',
  },
  solverConfig: {
    nodeCount: 36,
    edgeCount: 81,
    xpbdIterations: 20,
    scenariosVerified: SCENARIOS.length,
    valuesVerifiedPerEngine: SCENARIOS.length * (16 + 2 + 108),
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
  comparison1000Solves: {
    tsMedianMs: tsMed,
    bloodWasmMedianMs: wasmMed,
    bloodNativeMedianMs: nativeMed,
    wasmSpeedupVsTs: round3(tsMed / wasmMed),
    nativeSpeedupVsTs: round3(tsMed / nativeMed),
    tsSolvesPerSec: ts.benchmark1000Solves.solvesPerSec,
    bloodWasmSolvesPerSec: wasm.benchmark1000Solves.solvesPerSec,
    bloodNativeSolvesPerSec: nativeRes.report.benchmark_1000_solves.solves_per_sec,
  },
  ghostPhysicsSkullAB: {
    scenario: 'Right Lateral Decubitus (0 deg pitch, +90 deg roll, 35% CSF drainage, 1.8 kPa)',
    skullOn: {
      physicsMask: rightLatOn.physicsMask,
      meanDisplacementMm: rightLatOn.meanDisplacementMm,
      maxDisplacementMm: rightLatOn.maxDisplacementMm,
      midlineShiftMm: rightLatOn.midlineShiftMm,
      subfalcineRiskPct: rightLatOn.subfalcineRiskPct,
      monroKellieComplianceIndex: rightLatOn.monroKellieComplianceIndex,
    },
    skullOff: {
      physicsMask: rightLatNoSkull.physicsMask,
      meanDisplacementMm: rightLatNoSkull.meanDisplacementMm,
      maxDisplacementMm: rightLatNoSkull.maxDisplacementMm,
      midlineShiftMm: rightLatNoSkull.midlineShiftMm,
      subfalcineRiskPct: rightLatNoSkull.subfalcineRiskPct,
      monroKellieComplianceIndex: rightLatNoSkull.monroKellieComplianceIndex,
    },
    meanDisplacementMultiplier: round3(rightLatNoSkull.meanDisplacementMm / rightLatOn.meanDisplacementMm),
    maxDisplacementMultiplier: round3(rightLatNoSkull.maxDisplacementMm / rightLatOn.maxDisplacementMm),
  },
  paritySummary: {
    allExact: parityChecks.every((p) => p.exactParity),
    tolerance: 1e-6,
    globalMaxMetricAbsDiff,
    globalMaxDispAbsDiff,
  },
  scenarios: parityChecks,
};

writeFileSync(OUT_JSON, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(output, null, 2));
