import type { Vec3 } from "./types";
import {
  MMHG_TO_KPA,
  PATHOLOGY_BASELINE_ICP_MMHG,
  PATHOLOGY_CATALOG,
  evaluateLangfittEquilibrium,
  resolvePathologyCode,
  solvePathologyHomeostasis,
  type PathologyCode,
  type PathologyHomeostasisResult,
  type PathologyId,
} from "./pathology";

/** Numeric surgical approach codes shared verbatim with `packages/sim-blood/surgery.blood`. */
export const SURGERY_APPROACH_PTERIONAL = 0;
export const SURGERY_APPROACH_SUPRAORBITAL_KEYHOLE = 1;
export const SURGERY_APPROACH_INTERHEMISPHERIC = 2;
export const SURGERY_APPROACH_SUBOCCIPITAL = 3;

export const SURGERY_PHASE_COUNT = 6;
export const SURGERY_PHASE_METRIC_COUNT = 12;
export const SURGERY_TOTAL_PHASE_FLOATS = SURGERY_PHASE_COUNT * SURGERY_PHASE_METRIC_COUNT;
export const SURGERY_SUMMARY_METRIC_COUNT = 6;

const DEG_TO_RAD = 0.017453292519943295;
const SYLVIAN_DEFAULT_TARGET_SIM3D: Vec3 = [16.0, 6.0, 6.0];

export type SurgicalApproachCode = 0 | 1 | 2 | 3;

export type SurgicalApproachId =
  | "pterional"
  | "supraorbital_keyhole"
  | "interhemispheric"
  | "suboccipital";

export type SurgicalPhaseIndex = 0 | 1 | 2 | 3 | 4 | 5;

export type SurgicalPhaseId =
  | "pre_op"
  | "craniotomy"
  | "durotomy"
  | "csf_and_retraction"
  | "lesion_intervention"
  | "post_op";

export type SafetyVerdictCode = 0 | 1 | 2;
export type SafetyVerdict = "OPTIMAL" | "CAUTION" | "HIGH_RISK";

export const SAFETY_VERDICT_LABELS: readonly SafetyVerdict[] = [
  "OPTIMAL",
  "CAUTION",
  "HIGH_RISK",
] as const;

export const SURGICAL_PHASE_IDS: readonly SurgicalPhaseId[] = [
  "pre_op",
  "craniotomy",
  "durotomy",
  "csf_and_retraction",
  "lesion_intervention",
  "post_op",
] as const;

export const SURGICAL_PHASE_LABELS: readonly string[] = [
  "Pre-Op Baseline (Intact Skull & Dura)",
  "Craniotomy (Bone Flap Lifted)",
  "Durotomy (Dura Opened to Atmosphere)",
  "Cisternal CSF Drainage & Corridor Retraction",
  "Lesion Intervention (Resection / Clipping / Bypass)",
  "Post-Op Closure & Recovery Equilibrium",
] as const;

export interface SurgicalApproachCatalogEntry {
  code: SurgicalApproachCode;
  id: SurgicalApproachId;
  name: string;
  shortName: string;
  flapCenterSim3d: Vec3;
  flapNormal: Vec3;
  flapRadiusMm: number;
  flapAreaCm2: number;
  corridorBaselineWidthMm: number;
  retractionMultiplier: number;
  pneumocephalusFactor: number;
  recommendedForPathologies: readonly PathologyId[];
}

export interface SurgicalApproachMetadata extends SurgicalApproachCatalogEntry {
  workingDepthMm: number;
  recommendedForActivePathology: boolean;
}

function normalizeVec3(x: number, y: number, z: number): Vec3 {
  const len = Math.sqrt(x * x + y * y + z * z);
  if (len <= 1e-12) return [0.0, 1.0, 0.0];
  return [x / len, y / len, z / len];
}

function distVec3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/**
 * Four canonical neurosurgical craniotomy approaches with Sim3D coordinates,
 * normalized outward cranial normals, flap geometry, and biomechanical modifiers.
 * Shared verbatim with `packages/sim-blood/surgery.blood`.
 */
export const SURGICAL_APPROACH_CATALOG: readonly SurgicalApproachCatalogEntry[] = [
  {
    code: 0,
    id: "pterional",
    name: "Right Pterional (Frontotemporal) Craniotomy",
    shortName: "Right Pterional",
    flapCenterSim3d: [58.0, 14.0, 26.0],
    flapNormal: normalizeVec3(0.82, 0.22, 0.52),
    flapRadiusMm: 26.0,
    flapAreaCm2: Math.PI * 2.6 * 2.6,
    corridorBaselineWidthMm: 24.0,
    retractionMultiplier: 1.0,
    pneumocephalusFactor: 1.0,
    recommendedForPathologies: [
      "tuberculum_meningioma",
      "acoma_aneurysm",
      "moyamoya_vasculopathy",
    ],
  },
  {
    code: 1,
    id: "supraorbital_keyhole",
    name: "Right Supraorbital Keyhole Craniotomy",
    shortName: "Supraorbital Keyhole",
    flapCenterSim3d: [30.0, 10.0, 68.0],
    flapNormal: normalizeVec3(0.38, 0.14, 0.91),
    flapRadiusMm: 14.0,
    flapAreaCm2: Math.PI * 1.4 * 1.4,
    corridorBaselineWidthMm: 14.0,
    retractionMultiplier: 1.28,
    pneumocephalusFactor: 0.45,
    recommendedForPathologies: ["tuberculum_meningioma", "acoma_aneurysm"],
  },
  {
    code: 2,
    id: "interhemispheric",
    name: "Anterior Interhemispheric Transcallosal Craniotomy",
    shortName: "Interhemispheric",
    flapCenterSim3d: [12.0, 74.0, 16.0],
    flapNormal: normalizeVec3(0.18, 0.96, 0.22),
    flapRadiusMm: 20.0,
    flapAreaCm2: Math.PI * 2.0 * 2.0,
    corridorBaselineWidthMm: 18.0,
    retractionMultiplier: 1.12,
    pneumocephalusFactor: 0.85,
    recommendedForPathologies: ["intraventricular_tumor"],
  },
  {
    code: 3,
    id: "suboccipital",
    name: "Retrosigmoid / Suboccipital Craniotomy",
    shortName: "Suboccipital",
    flapCenterSim3d: [36.0, -38.0, -68.0],
    flapNormal: normalizeVec3(0.45, -0.4, -0.8),
    flapRadiusMm: 20.0,
    flapAreaCm2: Math.PI * 2.0 * 2.0,
    corridorBaselineWidthMm: 19.0,
    retractionMultiplier: 0.92,
    pneumocephalusFactor: 1.15,
    recommendedForPathologies: ["none"],
  },
] as const;

export interface SurgeryParams {
  approachId: SurgicalApproachId | SurgicalApproachCode | number;
  pathologyId: PathologyId | PathologyCode | number;
  /** Disease progression normalized in [0, 1]. */
  progression: number;
  /** Disease chronicity in months [1, 60]. */
  chronicityMonths?: number;
  /** Perilesional / ischemic edema factor in [0, 1]. */
  edemaFactor?: number;
  /** Mean arterial pressure in mmHg [65, 120]. */
  meanArterialPressureMmHg?: number;
  /** Controlled intra-operative cisternal CSF drainage volume in mL [0, 45] (default 22). */
  intraOpCsfDrainageMl?: number;
  /** Microsurgical corridor retractor intensity in [0, 1] (default 0.35). */
  retractionIntensity?: number;
  /** Resection / clipping / bypass completeness fraction in [0, 1] (default 0.95). */
  interventionFraction?: number;
  /** Surgical head elevation angle in degrees [0, 75] (default 20). */
  headElevationDeg?: number;
  /** Post-operative recovery window in days [1, 14] (default 7). */
  postOpRecoveryDays?: number;
}

export interface SurgicalPhaseMetrics {
  phaseIndex: SurgicalPhaseIndex;
  phaseId: SurgicalPhaseId;
  phaseLabel: string;
  icpMmHg: number;
  cppMmHg: number;
  complianceReservePct: number;
  brainShiftNavDriftMm: number;
  corticalBulgeMm: number;
  retractorPressureMmHg: number;
  corticalIschemiaRiskPct: number;
  corridorWorkingWidthMm: number;
  aneurysmWallStressKpa: number;
  opticVascularDecompressionPct: number;
  pneumocephalusMl: number;
  cerebrovascularReservePct: number;
}

export interface SurgeryTimelineResult {
  params: {
    approachCode: SurgicalApproachCode;
    approachId: SurgicalApproachId;
    pathologyCode: PathologyCode;
    pathologyId: PathologyId;
    progression: number;
    chronicityMonths: number;
    edemaFactor: number;
    meanArterialPressureMmHg: number;
    intraOpCsfDrainageMl: number;
    retractionIntensity: number;
    interventionFraction: number;
    headElevationDeg: number;
    postOpRecoveryDays: number;
  };
  baselinePathology: PathologyHomeostasisResult;
  approach: SurgicalApproachMetadata;
  corridorTargetSim3d: Vec3;
  phases: [
    SurgicalPhaseMetrics,
    SurgicalPhaseMetrics,
    SurgicalPhaseMetrics,
    SurgicalPhaseMetrics,
    SurgicalPhaseMetrics,
    SurgicalPhaseMetrics,
  ];
  overallSafetyScore: number;
  safetyVerdictCode: SafetyVerdictCode;
  safetyVerdict: SafetyVerdict;
  peakNavDriftMm: number;
  peakRetractorPressureMmHg: number;
  durotomyTransmuralDeltaKpa: number;
  postOpReExpansionPct: number;
  postOpIcpReductionMmHg: number;
  alerts: string[];
}

/** Convert a `SurgicalApproachId` or numeric code `0..3` into a canonical `SurgicalApproachCode`. */
export function resolveSurgicalApproachCode(
  idOrCode: SurgicalApproachId | SurgicalApproachCode | number,
): SurgicalApproachCode {
  if (typeof idOrCode === "number") {
    const rounded = Math.trunc(idOrCode);
    if (rounded >= 0 && rounded <= 3) {
      return rounded as SurgicalApproachCode;
    }
    return 0;
  }
  switch (idOrCode) {
    case "supraorbital_keyhole":
      return 1;
    case "interhemispheric":
      return 2;
    case "suboccipital":
      return 3;
    case "pterional":
    default:
      return 0;
  }
}

/** Look up static catalog metadata for a craniotomy approach. */
export function getSurgicalApproachEntry(
  idOrCode: SurgicalApproachId | SurgicalApproachCode | number,
): SurgicalApproachCatalogEntry {
  const code = resolveSurgicalApproachCode(idOrCode);
  return SURGICAL_APPROACH_CATALOG[code]!;
}

function isApproachRecommendedForPathology(
  approachCode: SurgicalApproachCode,
  pathologyCode: PathologyCode,
): boolean {
  if (pathologyCode === 0) return true;
  if (approachCode === 0) {
    return pathologyCode === 1 || pathologyCode === 3 || pathologyCode === 4;
  }
  if (approachCode === 1) {
    return pathologyCode === 1 || pathologyCode === 3;
  }
  if (approachCode === 2) {
    return pathologyCode === 2;
  }
  return false;
}

function computeAneurysmStressKpa(
  mapMmHg: number,
  phaseIcpMmHg: number,
  domeDiameterMm: number,
  progression: number,
): number {
  const pTmRaw = mapMmHg - phaseIcpMmHg;
  const pTmMmHg = pTmRaw > 10.0 ? pTmRaw : 10.0;
  const pTmKpa = pTmMmHg * MMHG_TO_KPA;
  const tRaw = 0.32 - 0.18 * progression;
  const wallThicknessMm = tRaw > 0.08 ? tRaw : 0.08;
  return (pTmKpa * (domeDiameterMm * 0.5)) / (2.0 * wallThicknessMm);
}

/**
 * Stage 5 Dual-Language Craniotomy, Durotomy & Pre-/Intra-/Post-Operative Cranial Dynamics Solver.
 *
 * Evaluates a complete 6-phase perioperative timeline (`pre_op` -> `craniotomy` ->
 * `durotomy` -> `csf_and_retraction` -> `lesion_intervention` -> `post_op`) with
 * bit-exact / IEEE-754 parity against `packages/sim-blood/surgery.blood`
 * (`sim_blood_solve_surgery`).
 */
export function solveSurgeryTimeline(params: SurgeryParams): SurgeryTimelineResult {
  const approachCode = resolveSurgicalApproachCode(params.approachId);
  const approachEntry = SURGICAL_APPROACH_CATALOG[approachCode]!;
  const pathologyCode = resolvePathologyCode(params.pathologyId);
  const pathologyEntry = PATHOLOGY_CATALOG[pathologyCode]!;

  const progression = clamp(params.progression, 0.0, 1.0);
  const chronicityMonths = clamp(
    params.chronicityMonths ?? pathologyEntry.defaultChronicityMonths,
    1.0,
    60.0,
  );
  const edemaFactor = clamp(params.edemaFactor ?? pathologyEntry.defaultEdemaFactor, 0.0, 1.0);
  const mapMmHg = clamp(params.meanArterialPressureMmHg ?? 90.0, 65.0, 120.0);
  const intraOpCsfDrainageMl = clamp(params.intraOpCsfDrainageMl ?? 22.0, 0.0, 45.0);
  const retractionIntensity = clamp(params.retractionIntensity ?? 0.35, 0.0, 1.0);
  const interventionFraction = clamp(params.interventionFraction ?? 0.95, 0.0, 1.0);
  const headElevationDeg = clamp(params.headElevationDeg ?? 20.0, 0.0, 75.0);
  const postOpRecoveryDays = clamp(params.postOpRecoveryDays ?? 7.0, 1.0, 14.0);

  // Stage 4 pre-op pathology homeostasis baseline
  const base = solvePathologyHomeostasis({
    pathologyId: pathologyCode,
    progression,
    chronicityMonths,
    edemaFactor,
    meanArterialPressureMmHg: mapMmHg,
  });

  const preIcp = base.equilibriumIcpMmHg;
  const flapAreaCm2 = approachEntry.flapAreaCm2;
  const corridorBaseW = approachEntry.corridorBaselineWidthMm;
  const retrMult = approachEntry.retractionMultiplier;
  const pneumoFactor = approachEntry.pneumocephalusFactor;

  const headElevRad = headElevationDeg * DEG_TO_RAD;
  const sinElev = Math.sin(headElevRad);
  const chronicityNorm = clamp((chronicityMonths - 1.0) / 59.0, 0.0, 1.0);
  const recoveryNorm = clamp((postOpRecoveryDays - 1.0) / 13.0, 0.0, 1.0);
  const reExpansionFrac = clamp(
    0.25 + 0.72 * (1.0 - Math.exp(-0.28 * (postOpRecoveryDays - 1.0))),
    0.25,
    0.97,
  );
  const dayDiff = postOpRecoveryDays - 1.5;
  const edemaPeakFactor = Math.exp(-(dayDiff * dayDiff) / 14.0);
  const isAneurysm = pathologyCode === 3;
  const isMoyamoya = pathologyCode === 4;

  // ── Phase 0: Pre-Op Baseline (Intact Skull & Dura) ─────────────────────────
  const icp0 = preIcp;
  const cpp0 = mapMmHg > icp0 ? mapMmHg - icp0 : 0.0;
  const comp0 = base.complianceReservePct;
  const shift0 = 0.0;
  const bulge0 = 0.0;
  const retrP0 = 0.0;
  const isch0 = 0.0;
  const corr0 = 0.0;
  const stress0 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp0, base.aneurysmDomeDiameterMm, progression)
    : 0.0;
  const decomp0 = 0.0;
  const pneumo0 = 0.0;
  const cvr0 = base.cerebrovascularReservePct;

  // ── Phase 1: Craniotomy (Bone Flap Lifted, Dura Intact) ────────────────────
  const boneReliefFracRaw = 0.14 + flapAreaCm2 / 90.0;
  const boneReliefFrac = boneReliefFracRaw < 0.32 ? boneReliefFracRaw : 0.32;
  const icp1Raw = preIcp - (preIcp - PATHOLOGY_BASELINE_ICP_MMHG) * boneReliefFrac;
  const icp1 = icp1Raw > 9.0 ? icp1Raw : 9.0;
  const cpp1 = mapMmHg > icp1 ? mapMmHg - icp1 : 0.0;
  const compReliefRaw = 0.1 + flapAreaCm2 / 110.0;
  const compRelief = compReliefRaw < 0.28 ? compReliefRaw : 0.28;
  const comp1 = clamp(comp0 + (100.0 - comp0) * compRelief, 0.0, 100.0);
  const shift1 = clamp((preIcp - 10.0) * 0.04, 0.0, 1.2);
  const bulge1 = clamp((preIcp - 16.0) * 0.05, 0.0, 1.8);
  const retrP1 = 0.0;
  const isch1 = 0.0;
  const corr1 = 0.0;
  const stress1 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp1, base.aneurysmDomeDiameterMm, progression)
    : 0.0;
  const decomp1 = 0.0;
  const pneumo1 = 0.0;
  const cvr1 = clamp(cvr0 + (icp0 - icp1) * 0.25, 5.0, 100.0);

  // ── Phase 2: Durotomy (Dura Opened to Atmosphere) ──────────────────────────
  const icp2 = 2.5 + clamp((preIcp - 10.0) * 0.18, 0.0, 9.0);
  const cpp2 = mapMmHg > icp2 ? mapMmHg - icp2 : 0.0;
  const preIcpExcess18 = preIcp > 18.0 ? preIcp - 18.0 : 0.0;
  const comp2 = clamp(82.0 - preIcpExcess18 * 1.15, 25.0, 96.0);
  const bulge2 = clamp((preIcp - 15.0) * 0.16, 0.0, 6.5);
  const shift2 = bulge2 + 0.6;
  const retrP2 = 0.0;
  const isch2 = 0.0;
  const corr2 = clamp(corridorBaseW * 0.65 - bulge2 * 1.1, 4.0, 42.0);
  const stress2 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp2, base.aneurysmDomeDiameterMm, progression)
    : 0.0;
  const decomp2 = 0.0;
  const pneumo2 = 0.0;
  const cvr2 = clamp(cvr0 + (icp0 - icp2) * 0.35, 5.0, 100.0);

  // ── Phase 3: Controlled Cisternal CSF Drainage & Corridor Retraction ───────
  const icp3Raw = icp2 - intraOpCsfDrainageMl * 0.06 + retractionIntensity * 3.2;
  const icp3 = icp3Raw > 1.5 ? icp3Raw : 1.5;
  const cpp3 = mapMmHg > icp3 ? mapMmHg - icp3 : 0.0;
  const comp3 = clamp(
    comp2 + intraOpCsfDrainageMl * 0.55 - retractionIntensity * 14.0,
    20.0,
    98.0,
  );
  const shift3 = clamp(
    0.8 + intraOpCsfDrainageMl * 0.17 * (0.65 + 0.75 * sinElev) + retractionIntensity * 2.8,
    0.0,
    16.0,
  );
  const bulge3 = clamp(bulge2 - intraOpCsfDrainageMl * 0.14, 0.0, 6.5);
  const preIcpExcess16 = preIcp > 16.0 ? preIcp - 16.0 : 0.0;
  const retrP3 = clamp(
    (14.0 + 38.0 * retractionIntensity) *
      retrMult *
      (1.0 - 0.48 * (intraOpCsfDrainageMl / 45.0)) *
      (1.0 + preIcpExcess16 * 0.015),
    4.0,
    75.0,
  );
  const isch3Raw = retrP3 > 18.0 ? (retrP3 - 18.0) * 2.4 : 0.0;
  const isch3 = clamp(isch3Raw, 0.0, 100.0);
  const corr3 = clamp(
    corridorBaseW + 0.24 * intraOpCsfDrainageMl + 7.5 * retractionIntensity - bulge3 * 1.1,
    4.0,
    48.0,
  );
  const stress3 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp3, base.aneurysmDomeDiameterMm, progression)
    : 0.0;
  const decomp3 = 0.0;
  const pneumo3 = clamp(
    intraOpCsfDrainageMl * 0.25 * pneumoFactor * (0.55 + 0.85 * sinElev),
    0.0,
    30.0,
  );
  const cvr3 = clamp(cvr2 - isch3 * 0.22, 5.0, 100.0);

  // ── Phase 4: Lesion Intervention (Resection / Clipping / Bypass) ───────────
  const icp4Raw = icp3 - base.lesionVolumeMl * interventionFraction * 0.08;
  const icp4 = icp4Raw > 1.5 ? icp4Raw : 1.5;
  const cpp4 = mapMmHg > icp4 ? mapMmHg - icp4 : 0.0;
  const comp4 = clamp(
    comp3 + base.lesionVolumeMl * interventionFraction * 0.65,
    25.0,
    99.0,
  );
  const shift4 = clamp(
    shift3 + base.lesionVolumeMl * interventionFraction * 0.14,
    0.0,
    18.0,
  );
  const bulge4 = clamp(bulge3 - base.lesionVolumeMl * interventionFraction * 0.12, 0.0, 6.5);
  const retrP4 = clamp(retrP3 * (1.0 - 0.18 * interventionFraction), 4.0, 75.0);
  const isch4Raw = retrP4 > 18.0 ? (retrP4 - 18.0) * 2.4 : 0.0;
  const isch4 = clamp(isch4Raw, 0.0, 100.0);
  const corr4 = clamp(
    corridorBaseW +
      0.24 * intraOpCsfDrainageMl +
      7.5 * retractionIntensity +
      base.lesionVolumeMl * interventionFraction * 0.22 -
      bulge4 * 1.1,
    4.0,
    52.0,
  );
  const stress4 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp4, base.aneurysmDomeDiameterMm, progression) *
      (1.0 - interventionFraction)
    : 0.0;
  const decomp4 = pathologyCode === 0 ? 0.0 : clamp(interventionFraction * 85.0, 0.0, 100.0);
  const pneumo4 = clamp(
    (intraOpCsfDrainageMl * 0.35 + base.lesionVolumeMl * interventionFraction * 0.25) *
      pneumoFactor *
      (0.55 + 0.85 * sinElev),
    0.0,
    40.0,
  );
  const cvr4 = isMoyamoya
    ? clamp(cvr3 + 52.0 * interventionFraction * 0.55, 5.0, 96.0)
    : clamp(cvr3 + (icp3 - icp4) * 0.3 + interventionFraction * 4.0, 5.0, 100.0);

  // ── Phase 5: Post-Op Closure & Recovery Monro-Kellie / Langfitt Equilibrium ─
  const pneumo5 = clamp(
    (intraOpCsfDrainageMl * 0.45 + base.lesionVolumeMl * interventionFraction * 0.35) *
      pneumoFactor *
      (0.55 + 0.85 * sinElev) *
      Math.exp(-0.18 * (postOpRecoveryDays - 1.0)),
    0.0,
    48.0,
  );
  const residualLesionMl = base.lesionVolumeMl * (1.0 - interventionFraction);
  const residualHydroMl = base.hydrocephalusVolumeMl * (1.0 - 0.85 * interventionFraction);
  const residualPreOpEdemaMl =
    base.edemaVolumeMl * (1.0 - 0.65 * interventionFraction * (0.4 + 0.6 * recoveryNorm));
  const reactiveEdemaMl =
    (1.5 +
      4.5 * retractionIntensity * retrMult +
      0.25 * base.lesionVolumeMl * interventionFraction) *
    (0.45 + 0.55 * edemaFactor) *
    edemaPeakFactor;
  const postOpVolumeLoadMl =
    residualLesionMl + residualHydroMl + residualPreOpEdemaMl + reactiveEdemaMl + 0.35 * pneumo5;

  const residualMonroObsPct = base.monroObstructionPct * (1.0 - 0.85 * interventionFraction);
  const postOpCapCsfMl =
    (30.0 + 24.0 * chronicityNorm) * (1.0 - 0.55 * (residualMonroObsPct / 100.0));
  const postEq = evaluateLangfittEquilibrium(
    postOpVolumeLoadMl,
    postOpCapCsfMl,
    base.capVenMl,
    base.elastancePerMl,
  );

  const icp5 = postEq.icpMmHg;
  const cpp5 = mapMmHg > icp5 ? mapMmHg - icp5 : 0.0;
  const postCsfDenom = postOpCapCsfMl > 1.0 ? postOpCapCsfMl : 1.0;
  const comp5 = clamp(
    100.0 *
      Math.exp(-0.075 * (icp5 - PATHOLOGY_BASELINE_ICP_MMHG)) *
      (1.0 - 0.35 * (postEq.csfCompensatedMl / postCsfDenom)),
    0.0,
    100.0,
  );
  const shift5 = shift4 * (1.0 - reExpansionFrac * 0.72);
  const bulge5 = 0.0;
  const retrP5 = 0.0;
  const isch5 = 0.0;
  const corr5 = 0.0;
  const stress5 = isAneurysm
    ? computeAneurysmStressKpa(mapMmHg, icp5, base.aneurysmDomeDiameterMm, progression) *
      (1.0 - interventionFraction)
    : 0.0;
  const decomp5 =
    pathologyCode === 0
      ? 0.0
      : clamp(interventionFraction * (72.0 + 24.0 * recoveryNorm), 0.0, 100.0);
  const icpDropPreToPost = preIcp > icp5 ? preIcp - icp5 : 0.0;
  const cvr5 = isMoyamoya
    ? clamp(
        base.cerebrovascularReservePct +
          52.0 * interventionFraction * (0.65 + 0.35 * recoveryNorm),
        5.0,
        96.0,
      )
    : clamp(
        base.cerebrovascularReservePct +
          icpDropPreToPost * 1.15 +
          interventionFraction * (100.0 - base.cerebrovascularReservePct) * (0.45 + 0.35 * recoveryNorm) -
          isch3 * 0.08 * edemaPeakFactor,
        5.0,
        100.0,
      );

  const phases: SurgeryTimelineResult["phases"] = [
    {
      phaseIndex: 0,
      phaseId: SURGICAL_PHASE_IDS[0]!,
      phaseLabel: SURGICAL_PHASE_LABELS[0]!,
      icpMmHg: icp0,
      cppMmHg: cpp0,
      complianceReservePct: comp0,
      brainShiftNavDriftMm: shift0,
      corticalBulgeMm: bulge0,
      retractorPressureMmHg: retrP0,
      corticalIschemiaRiskPct: isch0,
      corridorWorkingWidthMm: corr0,
      aneurysmWallStressKpa: stress0,
      opticVascularDecompressionPct: decomp0,
      pneumocephalusMl: pneumo0,
      cerebrovascularReservePct: cvr0,
    },
    {
      phaseIndex: 1,
      phaseId: SURGICAL_PHASE_IDS[1]!,
      phaseLabel: SURGICAL_PHASE_LABELS[1]!,
      icpMmHg: icp1,
      cppMmHg: cpp1,
      complianceReservePct: comp1,
      brainShiftNavDriftMm: shift1,
      corticalBulgeMm: bulge1,
      retractorPressureMmHg: retrP1,
      corticalIschemiaRiskPct: isch1,
      corridorWorkingWidthMm: corr1,
      aneurysmWallStressKpa: stress1,
      opticVascularDecompressionPct: decomp1,
      pneumocephalusMl: pneumo1,
      cerebrovascularReservePct: cvr1,
    },
    {
      phaseIndex: 2,
      phaseId: SURGICAL_PHASE_IDS[2]!,
      phaseLabel: SURGICAL_PHASE_LABELS[2]!,
      icpMmHg: icp2,
      cppMmHg: cpp2,
      complianceReservePct: comp2,
      brainShiftNavDriftMm: shift2,
      corticalBulgeMm: bulge2,
      retractorPressureMmHg: retrP2,
      corticalIschemiaRiskPct: isch2,
      corridorWorkingWidthMm: corr2,
      aneurysmWallStressKpa: stress2,
      opticVascularDecompressionPct: decomp2,
      pneumocephalusMl: pneumo2,
      cerebrovascularReservePct: cvr2,
    },
    {
      phaseIndex: 3,
      phaseId: SURGICAL_PHASE_IDS[3]!,
      phaseLabel: SURGICAL_PHASE_LABELS[3]!,
      icpMmHg: icp3,
      cppMmHg: cpp3,
      complianceReservePct: comp3,
      brainShiftNavDriftMm: shift3,
      corticalBulgeMm: bulge3,
      retractorPressureMmHg: retrP3,
      corticalIschemiaRiskPct: isch3,
      corridorWorkingWidthMm: corr3,
      aneurysmWallStressKpa: stress3,
      opticVascularDecompressionPct: decomp3,
      pneumocephalusMl: pneumo3,
      cerebrovascularReservePct: cvr3,
    },
    {
      phaseIndex: 4,
      phaseId: SURGICAL_PHASE_IDS[4]!,
      phaseLabel: SURGICAL_PHASE_LABELS[4]!,
      icpMmHg: icp4,
      cppMmHg: cpp4,
      complianceReservePct: comp4,
      brainShiftNavDriftMm: shift4,
      corticalBulgeMm: bulge4,
      retractorPressureMmHg: retrP4,
      corticalIschemiaRiskPct: isch4,
      corridorWorkingWidthMm: corr4,
      aneurysmWallStressKpa: stress4,
      opticVascularDecompressionPct: decomp4,
      pneumocephalusMl: pneumo4,
      cerebrovascularReservePct: cvr4,
    },
    {
      phaseIndex: 5,
      phaseId: SURGICAL_PHASE_IDS[5]!,
      phaseLabel: SURGICAL_PHASE_LABELS[5]!,
      icpMmHg: icp5,
      cppMmHg: cpp5,
      complianceReservePct: comp5,
      brainShiftNavDriftMm: shift5,
      corticalBulgeMm: bulge5,
      retractorPressureMmHg: retrP5,
      corticalIschemiaRiskPct: isch5,
      corridorWorkingWidthMm: corr5,
      aneurysmWallStressKpa: stress5,
      opticVascularDecompressionPct: decomp5,
      pneumocephalusMl: pneumo5,
      cerebrovascularReservePct: cvr5,
    },
  ];

  // ── Summary KPIs & Safety Verdict ──────────────────────────────────────────
  let peakNavDriftMm = 0.0;
  let peakRetractorPressureMmHg = 0.0;
  let peakIschemiaPct = 0.0;
  for (let k = 0; k < SURGERY_PHASE_COUNT; k++) {
    const ph = phases[k]!;
    if (ph.brainShiftNavDriftMm > peakNavDriftMm) {
      peakNavDriftMm = ph.brainShiftNavDriftMm;
    }
    if (ph.retractorPressureMmHg > peakRetractorPressureMmHg) {
      peakRetractorPressureMmHg = ph.retractorPressureMmHg;
    }
    if (ph.corticalIschemiaRiskPct > peakIschemiaPct) {
      peakIschemiaPct = ph.corticalIschemiaRiskPct;
    }
  }

  const durotomyTransmuralDeltaKpa = stress2 - stress0;
  const postOpReExpansionPct = reExpansionFrac * 100.0;
  const postOpIcpReductionMmHg = icp0 - icp5;
  const recommended = isApproachRecommendedForPathology(approachCode, pathologyCode);

  const penIschemia = peakIschemiaPct * 0.42;
  const penBulge = bulge2 * 4.5;
  const penDrift = peakNavDriftMm > 5.0 ? (peakNavDriftMm - 5.0) * 2.2 : 0.0;
  const penPneumo = pneumo5 > 8.0 ? (pneumo5 - 8.0) * 1.1 : 0.0;
  const penPostIcp = icp5 > 16.0 ? (icp5 - 16.0) * 1.8 : 0.0;
  const penDuroStressRaw = durotomyTransmuralDeltaKpa > 0.0 ? durotomyTransmuralDeltaKpa * 0.45 : 0.0;
  const penDuroStress = penDuroStressRaw < 18.0 ? penDuroStressRaw : 18.0;
  const penResidStressRaw = stress5 * 0.08;
  const penResidStress = penResidStressRaw < 25.0 ? penResidStressRaw : 25.0;
  const penLowCvr = cvr5 < 45.0 ? (45.0 - cvr5) * 0.85 : 0.0;
  const penMismatch = recommended ? 0.0 : 8.0;

  const overallSafetyScore = clamp(
    100.0 -
      (penIschemia +
        penBulge +
        penDrift +
        penPneumo +
        penPostIcp +
        penDuroStress +
        penResidStress +
        penLowCvr +
        penMismatch),
    0.0,
    100.0,
  );

  let safetyVerdictCode: SafetyVerdictCode;
  if (overallSafetyScore >= 75.0 && peakRetractorPressureMmHg < 28.0 && icp5 < 20.0) {
    safetyVerdictCode = 0;
  } else if (overallSafetyScore >= 50.0 && peakRetractorPressureMmHg < 42.0 && icp5 < 28.0) {
    safetyVerdictCode = 1;
  } else {
    safetyVerdictCode = 2;
  }

  const corridorTargetSim3d: Vec3 =
    pathologyCode === 0 ? SYLVIAN_DEFAULT_TARGET_SIM3D : pathologyEntry.anchorSim3dMm;
  const workingDepthMm = distVec3(approachEntry.flapCenterSim3d, corridorTargetSim3d);

  // ── Concise Clinical-Engineering Alerts ────────────────────────────────────
  const alerts: string[] = [];
  if (durotomyTransmuralDeltaKpa > 5.0) {
    alerts.push(
      `Durotomy ICP drop raises unclipped aneurysm transmural wall stress by +${durotomyTransmuralDeltaKpa.toFixed(1)} kPa — maintain strict normotension prior to clipping.`,
    );
  }
  if (bulge2 > 1.5) {
    alerts.push(
      `Elevated pre-op ICP (${preIcp.toFixed(1)} mmHg) drives ${bulge2.toFixed(1)} mm outward cortical bulge on durotomy — prioritize early cisternal/ventricular CSF release.`,
    );
  }
  if (peakRetractorPressureMmHg > 25.0) {
    alerts.push(
      `Peak retractor pressure (${peakRetractorPressureMmHg.toFixed(1)} mmHg) exceeds 25 mmHg ischemia threshold — increase CSF drainage or relax retraction.`,
    );
  }
  if (peakNavDriftMm > 6.0) {
    alerts.push(
      `Intra-op brain shift reaches ${peakNavDriftMm.toFixed(1)} mm — pre-op MRI neuronavigation requires intra-op ultrasound/iMRI recalibration.`,
    );
  }
  if (pneumo5 > 15.0) {
    alerts.push(
      `Significant post-op subdural pneumocephalus (${pneumo5.toFixed(1)} mL) — reduce head elevation and irrigate subdural space prior to dural closure.`,
    );
  }
  if (isAneurysm && stress5 > 20.0) {
    alerts.push(
      `Incomplete dome securing leaves ${stress5.toFixed(1)} kPa residual aneurysm wall stress post-operatively.`,
    );
  }
  if (icp5 > 20.0) {
    alerts.push(
      `Post-op ICP remains elevated at ${icp5.toFixed(1)} mmHg on Day ${postOpRecoveryDays.toFixed(0)} — monitor for acute post-op edema or residual mass effect.`,
    );
  }
  if (!recommended) {
    alerts.push(
      `Selected approach (${approachEntry.shortName}) is non-standard for ${pathologyEntry.shortName} — verify microsurgical corridor line-of-sight.`,
    );
  }

  return {
    params: {
      approachCode,
      approachId: approachEntry.id,
      pathologyCode,
      pathologyId: pathologyEntry.id,
      progression,
      chronicityMonths,
      edemaFactor,
      meanArterialPressureMmHg: mapMmHg,
      intraOpCsfDrainageMl,
      retractionIntensity,
      interventionFraction,
      headElevationDeg,
      postOpRecoveryDays,
    },
    baselinePathology: base,
    approach: {
      ...approachEntry,
      workingDepthMm,
      recommendedForActivePathology: recommended,
    },
    corridorTargetSim3d,
    phases,
    overallSafetyScore,
    safetyVerdictCode,
    safetyVerdict: SAFETY_VERDICT_LABELS[safetyVerdictCode]!,
    peakNavDriftMm,
    peakRetractorPressureMmHg,
    durotomyTransmuralDeltaKpa,
    postOpReExpansionPct,
    postOpIcpReductionMmHg,
    alerts,
  };
}
