#!/usr/bin/env node
/**
 * Stage 5 Dual-Language Craniotomy, Durotomy & Perioperative Cranial Dynamics Benchmark & Parity Suite
 *
 * Head-to-head comparison & IEEE-754 parity verification (< 1e-9) across:
 *   1. @simforge/sim-core-ts (Node.js V8 TypeScript)
 *   2. packages/sim-blood WASM32 (Blood v0.0.30 -> wasm32-unknown-unknown --release --lto full)
 *   3. packages/sim-blood Native (Blood v0.0.30 -> x86_64 ELF --release --lto full)
 *
 * Evaluates 8 complete surgical scenarios across all 4 craniotomy approaches & all 5 pathology modes,
 * verifies all 6 x 12 = 72 per-phase telemetry values + all 6 summary KPIs (78 values/scenario = 624 values),
 * benchmarks 10,000 full 6-phase perioperative timeline solves (7 runs), and writes
 * packages/sim-blood/benchmark-surgery.json.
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
const OUT_JSON = join(PKG_BLOOD, 'benchmark-surgery.json');

const SCENARIOS = [
  {
    id: 'pterional_acoma_clipped',
    approachCode: 0,
    pathologyCode: 3,
    progression: 0.6,
    chronicityMonths: 18.0,
    edemaFactor: 0.25,
    meanArterialPressureMmHg: 95.0,
    intraOpCsfDrainageMl: 22.0,
    retractionIntensity: 0.3,
    interventionFraction: 1.0,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 7.0,
  },
  {
    id: 'pterional_acoma_unsecured_high_map',
    approachCode: 0,
    pathologyCode: 3,
    progression: 0.85,
    chronicityMonths: 18.0,
    edemaFactor: 0.35,
    meanArterialPressureMmHg: 110.0,
    intraOpCsfDrainageMl: 25.0,
    retractionIntensity: 0.4,
    interventionFraction: 0.0,
    headElevationDeg: 25.0,
    postOpRecoveryDays: 3.0,
  },
  {
    id: 'keyhole_meningioma_optimal',
    approachCode: 1,
    pathologyCode: 1,
    progression: 0.65,
    chronicityMonths: 24.0,
    edemaFactor: 0.45,
    meanArterialPressureMmHg: 90.0,
    intraOpCsfDrainageMl: 30.0,
    retractionIntensity: 0.28,
    interventionFraction: 0.95,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 7.0,
  },
  {
    id: 'keyhole_meningioma_no_csf',
    approachCode: 1,
    pathologyCode: 1,
    progression: 0.65,
    chronicityMonths: 24.0,
    edemaFactor: 0.45,
    meanArterialPressureMmHg: 90.0,
    intraOpCsfDrainageMl: 0.0,
    retractionIntensity: 0.55,
    interventionFraction: 0.95,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 2.0,
  },
  {
    id: 'interhemispheric_intraventricular_day7',
    approachCode: 2,
    pathologyCode: 2,
    progression: 0.8,
    chronicityMonths: 6.0,
    edemaFactor: 0.55,
    meanArterialPressureMmHg: 90.0,
    intraOpCsfDrainageMl: 25.0,
    retractionIntensity: 0.38,
    interventionFraction: 0.95,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 7.0,
  },
  {
    id: 'interhemispheric_intraventricular_day14',
    approachCode: 2,
    pathologyCode: 2,
    progression: 0.8,
    chronicityMonths: 6.0,
    edemaFactor: 0.55,
    meanArterialPressureMmHg: 90.0,
    intraOpCsfDrainageMl: 25.0,
    retractionIntensity: 0.38,
    interventionFraction: 0.95,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 14.0,
  },
  {
    id: 'pterional_moyamoya_bypass',
    approachCode: 0,
    pathologyCode: 4,
    progression: 0.8,
    chronicityMonths: 24.0,
    edemaFactor: 0.35,
    meanArterialPressureMmHg: 90.0,
    intraOpCsfDrainageMl: 20.0,
    retractionIntensity: 0.28,
    interventionFraction: 0.95,
    headElevationDeg: 20.0,
    postOpRecoveryDays: 7.0,
  },
  {
    id: 'suboccipital_sitting_baseline',
    approachCode: 3,
    pathologyCode: 0,
    progression: 0.0,
    chronicityMonths: 12.0,
    edemaFactor: 0.0,
    meanArterialPressureMmHg: 88.0,
    intraOpCsfDrainageMl: 35.0,
    retractionIntensity: 0.35,
    interventionFraction: 0.0,
    headElevationDeg: 65.0,
    postOpRecoveryDays: 1.0,
  },
];

const VERDICT_LABELS = ['OPTIMAL', 'CAUTION', 'HIGH_RISK'];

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
    import { solveSurgeryTimeline } from "./src/index.ts";

    const SCENARIOS = ${JSON.stringify(SCENARIOS)};

    const flattenPhases = (phases: any[]): number[] => {
      const out: number[] = [];
      for (const p of phases) {
        out.push(
          p.icpMmHg,
          p.cppMmHg,
          p.complianceReservePct,
          p.brainShiftNavDriftMm,
          p.corticalBulgeMm,
          p.retractorPressureMmHg,
          p.corticalIschemiaRiskPct,
          p.corridorWorkingWidthMm,
          p.aneurysmWallStressKpa,
          p.opticVascularDecompressionPct,
          p.pneumocephalusMl,
          p.cerebrovascularReservePct,
        );
      }
      return out;
    };

    // Warmup
    for (let w = 0; w < 500; w++) {
      const c = SCENARIOS[w % 8]!;
      solveSurgeryTimeline({
        approachId: c.approachCode,
        pathologyId: c.pathologyCode,
        progression: c.progression,
        chronicityMonths: c.chronicityMonths,
        edemaFactor: c.edemaFactor,
        meanArterialPressureMmHg: c.meanArterialPressureMmHg,
        intraOpCsfDrainageMl: c.intraOpCsfDrainageMl,
        retractionIntensity: c.retractionIntensity,
        interventionFraction: c.interventionFraction,
        headElevationDeg: c.headElevationDeg,
        postOpRecoveryDays: c.postOpRecoveryDays,
      });
    }

    const runs = 7;
    const solves = 10000;
    const times: number[] = [];
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      let acc = 0;
      for (let k = 0; k < solves; k++) {
        const c = SCENARIOS[k % 8]!;
        const res = solveSurgeryTimeline({
          approachId: c.approachCode,
          pathologyId: c.pathologyCode,
          progression: c.progression,
          chronicityMonths: c.chronicityMonths,
          edemaFactor: c.edemaFactor,
          meanArterialPressureMmHg: c.meanArterialPressureMmHg,
          intraOpCsfDrainageMl: c.intraOpCsfDrainageMl,
          retractionIntensity: c.retractionIntensity,
          interventionFraction: c.interventionFraction,
          headElevationDeg: c.headElevationDeg,
          postOpRecoveryDays: c.postOpRecoveryDays,
        });
        acc += res.overallSafetyScore + res.phases[5].icpMmHg;
      }
      const elapsed = performance.now() - t0;
      if (acc >= 0) times.push(elapsed);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)]!;

    const scenarios = SCENARIOS.map((sc: any) => {
      const r = solveSurgeryTimeline({
        approachId: sc.approachCode,
        pathologyId: sc.pathologyCode,
        progression: sc.progression,
        chronicityMonths: sc.chronicityMonths,
        edemaFactor: sc.edemaFactor,
        meanArterialPressureMmHg: sc.meanArterialPressureMmHg,
        intraOpCsfDrainageMl: sc.intraOpCsfDrainageMl,
        retractionIntensity: sc.retractionIntensity,
        interventionFraction: sc.interventionFraction,
        headElevationDeg: sc.headElevationDeg,
        postOpRecoveryDays: sc.postOpRecoveryDays,
      });
      return {
        id: sc.id,
        approachId: r.approach.id,
        pathologyId: r.params.pathologyId,
        workingDepthMm: r.approach.workingDepthMm,
        overallSafetyScore: r.overallSafetyScore,
        safetyVerdictCode: r.safetyVerdictCode,
        safetyVerdict: r.safetyVerdict,
        peakNavDriftMm: r.peakNavDriftMm,
        peakRetractorPressureMmHg: r.peakRetractorPressureMmHg,
        durotomyTransmuralDeltaKpa: r.durotomyTransmuralDeltaKpa,
        postOpReExpansionPct: r.postOpReExpansionPct,
        postOpIcpReductionMmHg: r.postOpIcpReductionMmHg,
        alerts: r.alerts,
        phasesFlat: flattenPhases(r.phases),
      };
    });

    console.log(JSON.stringify({
      runtime: \`Node \${process.version} (\${process.platform}-\${process.arch})\`,
      benchmark10000Solves: {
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
  if (start === -1) throw new Error(`Unexpected TS surgery bench output:\n${raw}`);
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

  const phasesBytes = 72 * 8;
  const summaryBytes = 6 * 8;
  const phasesPtr = e.blood_alloc(phasesBytes, 16) >>> 0;
  const summaryPtr = e.blood_alloc(summaryBytes, 16) >>> 0;
  if (!phasesPtr || !summaryPtr) {
    throw new Error('blood_alloc failed for surgery WASM buffers');
  }

  const callSolve = (sc) => {
    const rc =
      e.sim_blood_solve_surgery(
        sc.approachCode,
        sc.pathologyCode,
        sc.progression,
        sc.chronicityMonths,
        sc.edemaFactor,
        sc.meanArterialPressureMmHg,
        sc.intraOpCsfDrainageMl,
        sc.retractionIntensity,
        sc.interventionFraction,
        sc.headElevationDeg,
        sc.postOpRecoveryDays,
        phasesPtr,
        72,
        summaryPtr,
        6,
      ) >>> 0;
    if (rc !== 1) throw new Error(`sim_blood_solve_surgery returned ${rc}, expected 1`);
    const pv = new Float64Array(e.memory.buffer, phasesPtr, 72);
    const sv = new Float64Array(e.memory.buffer, summaryPtr, 6);
    return {
      overallSafetyScore: sv[0],
      safetyVerdictCode: Math.round(sv[1]),
      peakNavDriftMm: sv[2],
      peakRetractorPressureMmHg: sv[3],
      durotomyTransmuralDeltaKpa: sv[4],
      postOpReExpansionPct: sv[5],
      phasesFlat: Array.from(pv),
    };
  };

  // Warmup
  for (let w = 0; w < 500; w++) {
    const sc = SCENARIOS[w % 8];
    e.sim_blood_solve_surgery(
      sc.approachCode,
      sc.pathologyCode,
      sc.progression,
      sc.chronicityMonths,
      sc.edemaFactor,
      sc.meanArterialPressureMmHg,
      sc.intraOpCsfDrainageMl,
      sc.retractionIntensity,
      sc.interventionFraction,
      sc.headElevationDeg,
      sc.postOpRecoveryDays,
      phasesPtr,
      72,
      summaryPtr,
      6,
    );
  }

  const runs = 7;
  const solves = 10000;
  const times = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    let acc = 0;
    for (let k = 0; k < solves; k++) {
      const sc = SCENARIOS[k % 8];
      const rc = e.sim_blood_solve_surgery(
        sc.approachCode,
        sc.pathologyCode,
        sc.progression,
        sc.chronicityMonths,
        sc.edemaFactor,
        sc.meanArterialPressureMmHg,
        sc.intraOpCsfDrainageMl,
        sc.retractionIntensity,
        sc.interventionFraction,
        sc.headElevationDeg,
        sc.postOpRecoveryDays,
        phasesPtr,
        72,
        summaryPtr,
        6,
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
    ...callSolve(sc),
  }));

  e.blood_free(summaryPtr, summaryBytes);
  e.blood_free(phasesPtr, phasesBytes);

  return {
    rawBytes: wasmBytes.length,
    gzipBytes,
    hostImports: imports.length,
    exports: exportsList,
    wasmRootTag: `0x${rootTag}`,
    benchmark10000Solves: {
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
  const raw = execFileSync(NATIVE_PATH, ['--surgery'], { encoding: 'utf8' });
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

let globalMaxPhaseAbsDiff = 0;
let globalMaxSummaryAbsDiff = 0;

const parityChecks = ts.scenarios.map((tsS, idx) => {
  const wS = wasm.scenarios[idx];
  const nS = nativeRes.report.scenarios[idx];

  let maxPhaseDiff = 0;
  for (let i = 0; i < 72; i++) {
    const a = tsS.phasesFlat[i];
    const b = wS.phasesFlat[i];
    const c = nS.phases_flat[i];
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxPhaseDiff) maxPhaseDiff = d;
  }

  const summaryPairs = [
    ['overallSafetyScore', tsS.overallSafetyScore, wS.overallSafetyScore, nS.overall_safety_score],
    ['peakNavDriftMm', tsS.peakNavDriftMm, wS.peakNavDriftMm, nS.peak_nav_drift_mm],
    ['peakRetractorPressureMmHg', tsS.peakRetractorPressureMmHg, wS.peakRetractorPressureMmHg, nS.peak_retractor_pressure_mmhg],
    ['durotomyTransmuralDeltaKpa', tsS.durotomyTransmuralDeltaKpa, wS.durotomyTransmuralDeltaKpa, nS.durotomy_transmural_delta_kpa],
    ['postOpReExpansionPct', tsS.postOpReExpansionPct, wS.postOpReExpansionPct, nS.post_op_re_expansion_pct],
  ];

  let maxSummaryDiff = 0;
  for (const [, a, b, c] of summaryPairs) {
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxSummaryDiff) maxSummaryDiff = d;
  }

  const verdictMatch =
    tsS.safetyVerdictCode === wS.safetyVerdictCode &&
    tsS.safetyVerdictCode === nS.safety_verdict_code;

  if (maxPhaseDiff > globalMaxPhaseAbsDiff) globalMaxPhaseAbsDiff = maxPhaseDiff;
  if (maxSummaryDiff > globalMaxSummaryAbsDiff) globalMaxSummaryAbsDiff = maxSummaryDiff;

  const exactParity = maxPhaseDiff < 1e-9 && maxSummaryDiff < 1e-9 && verdictMatch;
  if (!exactParity) {
    throw new Error(
      `Parity mismatch on ${tsS.id}: maxPhaseDiff=${maxPhaseDiff}, maxSummaryDiff=${maxSummaryDiff}, verdictMatch=${verdictMatch}`,
    );
  }

  const p = tsS.phasesFlat;
  return {
    id: tsS.id,
    approachId: tsS.approachId,
    pathologyId: tsS.pathologyId,
    workingDepthMm: round3(tsS.workingDepthMm),
    overallSafetyScore: round3(tsS.overallSafetyScore),
    safetyVerdictCode: tsS.safetyVerdictCode,
    safetyVerdict: VERDICT_LABELS[tsS.safetyVerdictCode],
    peakNavDriftMm: round3(tsS.peakNavDriftMm),
    peakRetractorPressureMmHg: round3(tsS.peakRetractorPressureMmHg),
    durotomyTransmuralDeltaKpa: round3(tsS.durotomyTransmuralDeltaKpa),
    postOpReExpansionPct: round3(tsS.postOpReExpansionPct),
    postOpIcpReductionMmHg: round3(tsS.postOpIcpReductionMmHg),
    keyPhases: {
      preOpIcpMmHg: round3(p[0]),
      durotomyIcpMmHg: round3(p[24]),
      postOpIcpMmHg: round3(p[60]),
      preOpCompliancePct: round3(p[2]),
      postOpCompliancePct: round3(p[62]),
      durotomyBulgeMm: round3(p[28]),
      preOpAneurysmStressKpa: round3(p[8]),
      durotomyAneurysmStressKpa: round3(p[32]),
      postOpAneurysmStressKpa: round3(p[68]),
      postOpPneumocephalusMl: round3(p[70]),
      preOpCvrPct: round3(p[11]),
      postOpCvrPct: round3(p[71]),
      postOpDecompressionPct: round3(p[69]),
    },
    alertsCount: tsS.alerts.length,
    maxPhaseAbsDiff: maxPhaseDiff,
    maxSummaryAbsDiff: maxSummaryDiff,
    exactParity,
  };
});

const tsMed = ts.benchmark10000Solves.medianMs;
const wasmMed = wasm.benchmark10000Solves.medianMs;
const nativeMed = round3(nativeRes.report.benchmark_10000_solves.median_ms);

const output = {
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    blood: bloodVersion,
    buildFlags: '--release --lto full',
  },
  solverConfig: {
    approachCatalogCount: 4,
    phaseCount: 6,
    metricsPerPhase: 12,
    phaseFloatsPerSolve: 72,
    summaryMetricsPerSolve: 6,
    totalValuesPerScenario: 78,
    scenariosVerified: SCENARIOS.length,
    valuesVerifiedPerEngine: SCENARIOS.length * 78,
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
  comparison10000Solves: {
    tsMedianMs: tsMed,
    bloodWasmMedianMs: wasmMed,
    bloodNativeMedianMs: nativeMed,
    wasmSpeedupVsTs: round3(tsMed / wasmMed),
    nativeSpeedupVsTs: round3(tsMed / nativeMed),
    tsSolvesPerSec: ts.benchmark10000Solves.solvesPerSec,
    bloodWasmSolvesPerSec: wasm.benchmark10000Solves.solvesPerSec,
    bloodNativeSolvesPerSec: nativeRes.report.benchmark_10000_solves.solves_per_sec,
  },
  paritySummary: {
    allExact: parityChecks.every((p) => p.exactParity),
    tolerance: 1e-9,
    globalMaxPhaseAbsDiff,
    globalMaxSummaryAbsDiff,
  },
  scenarios: parityChecks,
};

writeFileSync(OUT_JSON, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(output, null, 2));
