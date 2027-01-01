#!/usr/bin/env node
/**
 * Stage 4 Dual-Language Neuropathology & Intracranial Homeostasis Benchmark & Parity Suite
 *
 * Head-to-head comparison & IEEE-754 parity verification (< 1e-9) across:
 *   1. @simforge/sim-core-ts (Node.js V8 TypeScript)
 *   2. packages/sim-blood WASM32 (Blood v0.0.30 -> wasm32-unknown-unknown --release --lto full)
 *   3. packages/sim-blood Native (Blood v0.0.30 -> x86_64 ELF --release --lto full)
 *
 * Evaluates 15 clinical scenarios across all 5 pathology catalog modes (healthy baseline,
 * Tuberculum Sellae Meningioma, Intraventricular Foramen of Monro Tumor, AComA Saccular
 * Aneurysm, Moyamoya ICA Terminus Vasculopathy) × multiple progression/chronicity points,
 * verifies all 20 scalar telemetry metrics + all 25 Langfitt curve points per scenario,
 * benchmarks 10,000 full pathology + Langfitt solves (7 runs), and writes
 * packages/sim-blood/benchmark-pathology.json.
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
const OUT_JSON = join(PKG_BLOOD, 'benchmark-pathology.json');

const SCENARIOS = [
  { id: 'none_baseline', pathologyCode: 0, progression: 0.0, chronicityMonths: 12.0, edemaFactor: 0.0, meanArterialPressureMmHg: 90.0 },
  { id: 'none_baseline_high_p', pathologyCode: 0, progression: 0.8, chronicityMonths: 24.0, edemaFactor: 0.5, meanArterialPressureMmHg: 95.0 },
  { id: 'tuberculum_early_chronic', pathologyCode: 1, progression: 0.25, chronicityMonths: 24.0, edemaFactor: 0.4, meanArterialPressureMmHg: 90.0 },
  { id: 'tuberculum_moderate_subacute', pathologyCode: 1, progression: 0.65, chronicityMonths: 12.0, edemaFactor: 0.55, meanArterialPressureMmHg: 90.0 },
  { id: 'tuberculum_giant_acute', pathologyCode: 1, progression: 0.95, chronicityMonths: 2.0, edemaFactor: 0.85, meanArterialPressureMmHg: 92.0 },
  { id: 'tuberculum_giant_chronic', pathologyCode: 1, progression: 0.95, chronicityMonths: 48.0, edemaFactor: 0.85, meanArterialPressureMmHg: 92.0 },
  { id: 'intraventricular_mild', pathologyCode: 2, progression: 0.25, chronicityMonths: 12.0, edemaFactor: 0.4, meanArterialPressureMmHg: 90.0 },
  { id: 'intraventricular_moderate_chronic', pathologyCode: 2, progression: 0.55, chronicityMonths: 24.0, edemaFactor: 0.5, meanArterialPressureMmHg: 90.0 },
  { id: 'intraventricular_severe_acute', pathologyCode: 2, progression: 0.85, chronicityMonths: 3.0, edemaFactor: 0.65, meanArterialPressureMmHg: 90.0 },
  { id: 'acoma_small_unruptured', pathologyCode: 3, progression: 0.1, chronicityMonths: 18.0, edemaFactor: 0.2, meanArterialPressureMmHg: 90.0 },
  { id: 'acoma_medium_dome', pathologyCode: 3, progression: 0.5, chronicityMonths: 18.0, edemaFactor: 0.3, meanArterialPressureMmHg: 95.0 },
  { id: 'acoma_giant_hypertensive', pathologyCode: 3, progression: 0.95, chronicityMonths: 18.0, edemaFactor: 0.5, meanArterialPressureMmHg: 110.0 },
  { id: 'moyamoya_early_chronic', pathologyCode: 4, progression: 0.3, chronicityMonths: 36.0, edemaFactor: 0.2, meanArterialPressureMmHg: 90.0 },
  { id: 'moyamoya_advanced_chronic', pathologyCode: 4, progression: 0.85, chronicityMonths: 48.0, edemaFactor: 0.4, meanArterialPressureMmHg: 90.0 },
  { id: 'moyamoya_advanced_acute', pathologyCode: 4, progression: 0.85, chronicityMonths: 3.0, edemaFactor: 0.4, meanArterialPressureMmHg: 90.0 },
];

const BENCH_CASES = [
  { code: 0, prog: 0.0, chron: 12.0, edema: 0.0, map: 90.0 },
  { code: 1, prog: 0.35, chron: 24.0, edema: 0.45, map: 90.0 },
  { code: 1, prog: 0.85, chron: 4.0, edema: 0.8, map: 95.0 },
  { code: 2, prog: 0.35, chron: 12.0, edema: 0.5, map: 90.0 },
  { code: 2, prog: 0.85, chron: 3.0, edema: 0.7, map: 88.0 },
  { code: 3, prog: 0.25, chron: 18.0, edema: 0.2, map: 90.0 },
  { code: 3, prog: 0.9, chron: 18.0, edema: 0.55, map: 105.0 },
  { code: 4, prog: 0.4, chron: 36.0, edema: 0.3, map: 92.0 },
  { code: 4, prog: 0.85, chron: 4.0, edema: 0.45, map: 85.0 },
  { code: 2, prog: 0.6, chron: 36.0, edema: 0.55, map: 90.0 },
];

const HOMEOSTASIS_LABELS = ['COMPENSATED', 'BORDERLINE', 'DECOMPENSATING'];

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
    import { solvePathologyHomeostasis } from "./src/index.ts";

    const SCENARIOS = ${JSON.stringify(SCENARIOS)};
    const BENCH_CASES = ${JSON.stringify(BENCH_CASES)};

    // Warmup
    for (let w = 0; w < 500; w++) {
      const c = BENCH_CASES[w % 10]!;
      solvePathologyHomeostasis({
        pathologyId: c.code,
        progression: c.prog,
        chronicityMonths: c.chron,
        edemaFactor: c.edema,
        meanArterialPressureMmHg: c.map,
      });
    }

    const runs = 7;
    const solves = 10000;
    const times: number[] = [];
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      let acc = 0;
      for (let k = 0; k < solves; k++) {
        const c = BENCH_CASES[k % 10]!;
        const res = solvePathologyHomeostasis({
          pathologyId: c.code,
          progression: c.prog,
          chronicityMonths: c.chron,
          edemaFactor: c.edema,
          meanArterialPressureMmHg: c.map,
        });
        acc += res.equilibriumIcpMmHg + res.langfittIcpMmHg[24]!;
      }
      const elapsed = performance.now() - t0;
      if (acc >= 0) times.push(elapsed);
    }
    times.sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)]!;

    const scenarios = SCENARIOS.map((sc: any) => {
      const r = solvePathologyHomeostasis({
        pathologyId: sc.pathologyCode,
        progression: sc.progression,
        chronicityMonths: sc.chronicityMonths,
        edemaFactor: sc.edemaFactor,
        meanArterialPressureMmHg: sc.meanArterialPressureMmHg,
      });
      return { id: sc.id, ...r };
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
  if (start === -1) throw new Error(`Unexpected TS pathology bench output:\n${raw}`);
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

  const metricsBytes = 20 * 8;
  const langfittBytes = 25 * 8;
  const metricsPtr = e.blood_alloc(metricsBytes, 16) >>> 0;
  const langfittPtr = e.blood_alloc(langfittBytes, 16) >>> 0;
  if (!metricsPtr || !langfittPtr) {
    throw new Error('blood_alloc failed for pathology WASM buffers');
  }

  const callSolve = (code, prog, chron, edema, map) => {
    const rc =
      e.sim_blood_solve_pathology(
        code,
        prog,
        chron,
        edema,
        map,
        metricsPtr,
        20,
        langfittPtr,
        25,
      ) >>> 0;
    if (rc !== 1) throw new Error(`sim_blood_solve_pathology returned ${rc}, expected 1`);
    const mv = new Float64Array(e.memory.buffer, metricsPtr, 20);
    const lv = new Float64Array(e.memory.buffer, langfittPtr, 25);
    return {
      lesionVolumeMl: mv[0],
      edemaVolumeMl: mv[1],
      hydrocephalusVolumeMl: mv[2],
      totalVolumeLoadMl: mv[3],
      csfCompensatedMl: mv[4],
      venousCompensatedMl: mv[5],
      uncompensatedVolumeMl: mv[6],
      equilibriumIcpMmHg: mv[7],
      cppMmHg: mv[8],
      complianceReservePct: mv[9],
      homeostasisCode: Math.round(mv[10]),
      lesionRadiusMm: mv[11],
      monroObstructionPct: mv[12],
      ventricularScaleFactor: mv[13],
      midlineShiftAddedMm: mv[14],
      opticChiasmElevationMm: mv[15],
      vascularDisplacementMm: mv[16],
      aneurysmWallStressKpa: mv[17],
      cerebrovascularReservePct: mv[18],
      collateralRecruitmentPct: mv[19],
      langfittIcpMmHg: Array.from(lv),
    };
  };

  // Warmup
  for (let w = 0; w < 500; w++) {
    const c = BENCH_CASES[w % 10];
    e.sim_blood_solve_pathology(
      c.code,
      c.prog,
      c.chron,
      c.edema,
      c.map,
      metricsPtr,
      20,
      langfittPtr,
      25,
    );
  }

  const runs = 7;
  const solves = 10000;
  const times = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    let acc = 0;
    for (let k = 0; k < solves; k++) {
      const c = BENCH_CASES[k % 10];
      const rc = e.sim_blood_solve_pathology(
        c.code,
        c.prog,
        c.chron,
        c.edema,
        c.map,
        metricsPtr,
        20,
        langfittPtr,
        25,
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
      sc.pathologyCode,
      sc.progression,
      sc.chronicityMonths,
      sc.edemaFactor,
      sc.meanArterialPressureMmHg,
    ),
  }));

  e.blood_free(langfittPtr, langfittBytes);
  e.blood_free(metricsPtr, metricsBytes);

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
  const raw = execFileSync(NATIVE_PATH, ['--pathology'], { encoding: 'utf8' });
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
let globalMaxLangfittAbsDiff = 0;

const parityChecks = ts.scenarios.map((tsS, idx) => {
  const wS = wasm.scenarios[idx];
  const nS = nativeRes.report.scenarios[idx];

  const metricPairs = [
    ['lesionVolumeMl', tsS.lesionVolumeMl, wS.lesionVolumeMl, nS.lesion_volume_ml],
    ['edemaVolumeMl', tsS.edemaVolumeMl, wS.edemaVolumeMl, nS.edema_volume_ml],
    ['hydrocephalusVolumeMl', tsS.hydrocephalusVolumeMl, wS.hydrocephalusVolumeMl, nS.hydrocephalus_volume_ml],
    ['totalVolumeLoadMl', tsS.totalVolumeLoadMl, wS.totalVolumeLoadMl, nS.total_volume_load_ml],
    ['csfCompensatedMl', tsS.csfCompensatedMl, wS.csfCompensatedMl, nS.csf_compensated_ml],
    ['venousCompensatedMl', tsS.venousCompensatedMl, wS.venousCompensatedMl, nS.venous_compensated_ml],
    ['uncompensatedVolumeMl', tsS.uncompensatedVolumeMl, wS.uncompensatedVolumeMl, nS.uncompensated_volume_ml],
    ['equilibriumIcpMmHg', tsS.equilibriumIcpMmHg, wS.equilibriumIcpMmHg, nS.equilibrium_icp_mmhg],
    ['cppMmHg', tsS.cppMmHg, wS.cppMmHg, nS.cpp_mmhg],
    ['complianceReservePct', tsS.complianceReservePct, wS.complianceReservePct, nS.compliance_reserve_pct],
    ['lesionRadiusMm', tsS.lesionRadiusMm, wS.lesionRadiusMm, nS.lesion_radius_mm],
    ['monroObstructionPct', tsS.monroObstructionPct, wS.monroObstructionPct, nS.monro_obstruction_pct],
    ['ventricularScaleFactor', tsS.ventricularScaleFactor, wS.ventricularScaleFactor, nS.ventricular_scale_factor],
    ['midlineShiftAddedMm', tsS.midlineShiftAddedMm, wS.midlineShiftAddedMm, nS.midline_shift_added_mm],
    ['opticChiasmElevationMm', tsS.opticChiasmElevationMm, wS.opticChiasmElevationMm, nS.optic_chiasm_elevation_mm],
    ['vascularDisplacementMm', tsS.vascularDisplacementMm, wS.vascularDisplacementMm, nS.vascular_displacement_mm],
    ['aneurysmWallStressKpa', tsS.aneurysmWallStressKpa, wS.aneurysmWallStressKpa, nS.aneurysm_wall_stress_kpa],
    ['cerebrovascularReservePct', tsS.cerebrovascularReservePct, wS.cerebrovascularReservePct, nS.cerebrovascular_reserve_pct],
    ['collateralRecruitmentPct', tsS.collateralRecruitmentPct, wS.collateralRecruitmentPct, nS.collateral_recruitment_pct],
  ];

  let maxMetricDiff = 0;
  for (const [, a, b, c] of metricPairs) {
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxMetricDiff) maxMetricDiff = d;
  }

  let maxLangfittDiff = 0;
  for (let i = 0; i < 25; i++) {
    const a = tsS.langfittIcpMmHg[i];
    const b = wS.langfittIcpMmHg[i];
    const c = nS.langfitt_icp_mmhg[i];
    const d = Math.max(Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
    if (d > maxLangfittDiff) maxLangfittDiff = d;
  }

  const codeMatch =
    tsS.homeostasisCode === wS.homeostasisCode && tsS.homeostasisCode === nS.homeostasis_code;

  if (maxMetricDiff > globalMaxMetricAbsDiff) globalMaxMetricAbsDiff = maxMetricDiff;
  if (maxLangfittDiff > globalMaxLangfittAbsDiff) globalMaxLangfittAbsDiff = maxLangfittDiff;

  const exactParity = maxMetricDiff < 1e-9 && maxLangfittDiff < 1e-9 && codeMatch;
  if (!exactParity) {
    throw new Error(
      `Parity mismatch on ${tsS.id}: maxMetricDiff=${maxMetricDiff}, maxLangfittDiff=${maxLangfittDiff}, codeMatch=${codeMatch}`,
    );
  }

  return {
    id: tsS.id,
    pathologyCode: SCENARIOS[idx].pathologyCode,
    pathologyId: tsS.pathologyId,
    progression: SCENARIOS[idx].progression,
    chronicityMonths: SCENARIOS[idx].chronicityMonths,
    edemaFactor: SCENARIOS[idx].edemaFactor,
    meanArterialPressureMmHg: SCENARIOS[idx].meanArterialPressureMmHg,
    lesionVolumeMl: round4(tsS.lesionVolumeMl),
    edemaVolumeMl: round4(tsS.edemaVolumeMl),
    hydrocephalusVolumeMl: round4(tsS.hydrocephalusVolumeMl),
    totalVolumeLoadMl: round4(tsS.totalVolumeLoadMl),
    csfCompensatedMl: round4(tsS.csfCompensatedMl),
    venousCompensatedMl: round4(tsS.venousCompensatedMl),
    uncompensatedVolumeMl: round4(tsS.uncompensatedVolumeMl),
    equilibriumIcpMmHg: round4(tsS.equilibriumIcpMmHg),
    cppMmHg: round4(tsS.cppMmHg),
    complianceReservePct: round3(tsS.complianceReservePct),
    homeostasisCode: tsS.homeostasisCode,
    homeostasisState: HOMEOSTASIS_LABELS[tsS.homeostasisCode],
    lesionRadiusMm: round4(tsS.lesionRadiusMm),
    monroObstructionPct: round3(tsS.monroObstructionPct),
    ventricularScaleFactor: round4(tsS.ventricularScaleFactor),
    midlineShiftAddedMm: round4(tsS.midlineShiftAddedMm),
    opticChiasmElevationMm: round4(tsS.opticChiasmElevationMm),
    vascularDisplacementMm: round4(tsS.vascularDisplacementMm),
    aneurysmWallStressKpa: round3(tsS.aneurysmWallStressKpa),
    cerebrovascularReservePct: round3(tsS.cerebrovascularReservePct),
    collateralRecruitmentPct: round3(tsS.collateralRecruitmentPct),
    langfittEndpoint60MlIcpMmHg: round4(tsS.langfittIcpMmHg[24]),
    maxMetricAbsDiff: maxMetricDiff,
    maxLangfittAbsDiff: maxLangfittDiff,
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
    pathologyCatalogCount: 5,
    scalarMetricsPerSolve: 20,
    langfittCurvePoints: 25,
    langfittVolumeRangeMl: [0.0, 60.0],
    scenariosVerified: SCENARIOS.length,
    valuesVerifiedPerEngine: SCENARIOS.length * (20 + 25),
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
    globalMaxMetricAbsDiff,
    globalMaxLangfittAbsDiff,
  },
  scenarios: parityChecks,
};

writeFileSync(OUT_JSON, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(output, null, 2));
