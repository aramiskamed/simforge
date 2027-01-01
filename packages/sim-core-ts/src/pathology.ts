import type { Vec3 } from "./types";

/** Numeric pathology catalog codes shared verbatim with `packages/sim-blood/pathology.blood`. */
export const PATHOLOGY_CODE_NONE = 0;
export const PATHOLOGY_CODE_TUBERCULUM_MENINGIOMA = 1;
export const PATHOLOGY_CODE_INTRAVENTRICULAR_TUMOR = 2;
export const PATHOLOGY_CODE_ACOMA_ANEURYSM = 3;
export const PATHOLOGY_CODE_MOYAMOYA_VASCULOPATHY = 4;

export const PATHOLOGY_METRIC_COUNT = 20;
export const PATHOLOGY_LANGFITT_POINTS = 25;
export const PATHOLOGY_LANGFITT_MAX_VOLUME_ML = 60.0;
export const PATHOLOGY_LANGFITT_STEP_ML = 2.5;

export const PATHOLOGY_BASELINE_ICP_MMHG = 10.0;
export const PATHOLOGY_MAX_ICP_MMHG = 85.0;
export const MMHG_TO_KPA = 0.133322;

export type PathologyCode = 0 | 1 | 2 | 3 | 4;

export type PathologyId =
  | "none"
  | "tuberculum_meningioma"
  | "intraventricular_tumor"
  | "acoma_aneurysm"
  | "moyamoya_vasculopathy";

export type HomeostasisCode = 0 | 1 | 2;
export type HomeostasisState = "COMPENSATED" | "BORDERLINE" | "DECOMPENSATING";

export const HOMEOSTASIS_STATE_LABELS: readonly HomeostasisState[] = [
  "COMPENSATED",
  "BORDERLINE",
  "DECOMPENSATING",
] as const;

export interface PathologyCatalogEntry {
  code: PathologyCode;
  id: PathologyId;
  name: string;
  shortName: string;
  category: "baseline" | "skull_base_tumor" | "intraventricular_tumor" | "vascular_aneurysm" | "occlusive_vasculopathy";
  anchorSim3dMm: Vec3;
  anatomicalTarget: string;
  primaryMechanism: string;
  defaultChronicityMonths: number;
  defaultEdemaFactor: number;
}

export const PATHOLOGY_CATALOG: readonly PathologyCatalogEntry[] = [
  {
    code: 0,
    id: "none",
    name: "Healthy Baseline Synthetic Phantom",
    shortName: "Healthy Baseline",
    category: "baseline",
    anchorSim3dMm: [0.0, 0.0, 0.0],
    anatomicalTarget: "Normotensive Intracranial Vault",
    primaryMechanism: "Unperturbed Monro-Kellie equilibrium (ICP 10 mmHg, 100% reserve)",
    defaultChronicityMonths: 12.0,
    defaultEdemaFactor: 0.0,
  },
  {
    code: 1,
    id: "tuberculum_meningioma",
    name: "Tuberculum Sellae Meningioma",
    shortName: "Tuberculum Meningioma",
    category: "skull_base_tumor",
    anchorSim3dMm: [0.0, -16.5, 11.5],
    anatomicalTarget: "Suprasellar Cistern / Optic Chiasm / ACA A1-AComA Complex",
    primaryMechanism: "Extra-axial mass effect elevating optic chiasm & draping ACA A1/AComA",
    defaultChronicityMonths: 24.0,
    defaultEdemaFactor: 0.45,
  },
  {
    code: 2,
    id: "intraventricular_tumor",
    name: "Intraventricular Tumor (Foramen of Monro)",
    shortName: "Foramen of Monro Tumor",
    category: "intraventricular_tumor",
    anchorSim3dMm: [2.5, 9.5, -1.5],
    anatomicalTarget: "Right Foramen of Monro / Septum Pellucidum / Lateral Ventricles",
    primaryMechanism: "Acute/subacute CSF outflow obstruction causing obstructive hydrocephalus & asymmetric ventriculomegaly",
    defaultChronicityMonths: 6.0,
    defaultEdemaFactor: 0.55,
  },
  {
    code: 3,
    id: "acoma_aneurysm",
    name: "AComA Saccular Aneurysm",
    shortName: "AComA Aneurysm",
    category: "vascular_aneurysm",
    anchorSim3dMm: [0.5, -9.8, 14.2],
    anatomicalTarget: "Anterior Communicating Artery / A1-A2 Junction / Recurrent Artery of Heubner",
    primaryMechanism: "Transmural Laplace wall stress escalation in thinning saccular dome (3-22 mm)",
    defaultChronicityMonths: 18.0,
    defaultEdemaFactor: 0.25,
  },
  {
    code: 4,
    id: "moyamoya_vasculopathy",
    name: "Moyamoya ICA Terminus Stenosis & Collaterals",
    shortName: "Moyamoya Vasculopathy",
    category: "occlusive_vasculopathy",
    anchorSim3dMm: [14.0, -10.5, 5.0],
    anatomicalTarget: "Supraclinoid ICA Terminus / Proximal M1-A1 / Basal Lenticulostriate Collaterals",
    primaryMechanism: "Progressive Poiseuille r^4 conductance loss exhausting cerebrovascular reserve (CVR)",
    defaultChronicityMonths: 36.0,
    defaultEdemaFactor: 0.35,
  },
] as const;

export interface PathologyParams {
  pathologyId: PathologyId | PathologyCode;
  /** Disease progression normalized in [0, 1]. */
  progression: number;
  /** Duration of disease evolution in months [1, 60]. */
  chronicityMonths?: number;
  /** Perilesional / transependymal / ischemic edema factor in [0, 1]. */
  edemaFactor?: number;
  /** Mean arterial pressure in mmHg [65, 120]. */
  meanArterialPressureMmHg?: number;
}

export interface LangfittCurvePoint {
  addedVolumeMl: number;
  icpMmHg: number;
}

export interface PathologyHomeostasisResult {
  pathologyCode: PathologyCode;
  pathologyId: PathologyId;
  pathologyName: string;
  anchorSim3dMm: Vec3;
  params: {
    pathologyCode: PathologyCode;
    pathologyId: PathologyId;
    progression: number;
    chronicityMonths: number;
    edemaFactor: number;
    meanArterialPressureMmHg: number;
  };
  // Compartment volumes (mL)
  lesionVolumeMl: number;
  edemaVolumeMl: number;
  hydrocephalusVolumeMl: number;
  totalVolumeLoadMl: number;
  // Monro-Kellie compensation (mL)
  capCsfMl: number;
  capVenMl: number;
  csfCompensatedMl: number;
  venousCompensatedMl: number;
  uncompensatedVolumeMl: number;
  // Langfitt Pressure-Volume equilibrium
  elastancePerMl: number;
  equilibriumIcpMmHg: number;
  cppMmHg: number;
  complianceReservePct: number;
  homeostasisCode: HomeostasisCode;
  homeostasisState: HomeostasisState;
  // Local anatomical & vascular pathology effects
  lesionRadiusMm: number;
  monroObstructionPct: number;
  ventricularScaleFactor: number;
  midlineShiftAddedMm: number;
  opticChiasmElevationMm: number;
  vascularDisplacementMm: number;
  aneurysmDomeDiameterMm: number;
  aneurysmNeckMm: number;
  aneurysmAspectRatio: number;
  aneurysmWallStressKpa: number;
  stenosisPct: number;
  poiseuilleConductance: number;
  cerebrovascularReservePct: number;
  collateralRecruitmentPct: number;
  // 25-point Langfitt pressure-volume curve (0..60 mL in 2.5 mL increments)
  langfittCurve: LangfittCurvePoint[];
  langfittIcpMmHg: number[];
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function powNonNeg(base: number, exp: number): number {
  if (base <= 0.0) return 0.0;
  return Math.pow(base, exp);
}

/** Convert a `PathologyId` or numeric code `0..4` into a canonical `PathologyCode`. */
export function resolvePathologyCode(idOrCode: PathologyId | PathologyCode | number): PathologyCode {
  if (typeof idOrCode === "number") {
    const rounded = Math.trunc(idOrCode);
    if (rounded >= 0 && rounded <= 4) {
      return rounded as PathologyCode;
    }
    return 0;
  }
  switch (idOrCode) {
    case "tuberculum_meningioma":
      return 1;
    case "intraventricular_tumor":
      return 2;
    case "acoma_aneurysm":
      return 3;
    case "moyamoya_vasculopathy":
      return 4;
    case "none":
    default:
      return 0;
  }
}

/** Look up metadata from the canonical pathology catalog. */
export function getPathologyCatalogEntry(idOrCode: PathologyId | PathologyCode | number): PathologyCatalogEntry {
  const code = resolvePathologyCode(idOrCode);
  return PATHOLOGY_CATALOG[code]!;
}

/**
 * Evaluate Monro-Kellie CSF/venous buffering and Langfitt exponential ICP for any
 * added intracranial volume `volumeMl` under given compensatory capacities and elastance.
 */
export function evaluateLangfittEquilibrium(
  volumeMl: number,
  capCsfMl: number,
  capVenMl: number,
  elastancePerMl: number,
): {
  csfCompensatedMl: number;
  venousCompensatedMl: number;
  uncompensatedVolumeMl: number;
  icpMmHg: number;
} {
  const vLoad = volumeMl > 0.0 ? volumeMl : 0.0;
  const csfDenom = capCsfMl > 1.0 ? capCsfMl : 1.0;
  const csfRaw = capCsfMl * (1.0 - Math.exp((-0.72 * vLoad) / csfDenom));
  const csfMax = vLoad < capCsfMl ? vLoad : capCsfMl;
  const csfCompensatedMl = csfRaw < csfMax ? csfRaw : csfMax;

  const rem1Raw = vLoad - csfCompensatedMl;
  const rem1 = rem1Raw > 0.0 ? rem1Raw : 0.0;

  const venDenom = capVenMl > 1.0 ? capVenMl : 1.0;
  const venRaw = capVenMl * (1.0 - Math.exp((-0.78 * rem1) / venDenom));
  const venMax = rem1 < capVenMl ? rem1 : capVenMl;
  const venousCompensatedMl = venRaw < venMax ? venRaw : venMax;

  const uncompRaw = vLoad - csfCompensatedMl - venousCompensatedMl;
  const uncompensatedVolumeMl = uncompRaw > 0.0 ? uncompRaw : 0.0;

  const icpMmHg = clamp(
    PATHOLOGY_BASELINE_ICP_MMHG * Math.exp(elastancePerMl * uncompensatedVolumeMl),
    PATHOLOGY_BASELINE_ICP_MMHG,
    PATHOLOGY_MAX_ICP_MMHG,
  );

  return {
    csfCompensatedMl,
    venousCompensatedMl,
    uncompensatedVolumeMl,
    icpMmHg,
  };
}

/**
 * Stage 4 Deterministic Neuropathology & Intracranial Homeostasis Solver
 * (Monro-Kellie Doctrine + Langfitt Exponential Pressure-Volume Curve).
 *
 * Bit-exact / IEEE-754 parity with `packages/sim-blood/pathology.blood`
 * (`sim_blood_solve_pathology`).
 */
export function solvePathologyHomeostasis(params: PathologyParams): PathologyHomeostasisResult {
  const code = resolvePathologyCode(params.pathologyId);
  const entry = PATHOLOGY_CATALOG[code]!;
  const p = clamp(params.progression, 0.0, 1.0);
  const chronicityMonths = clamp(params.chronicityMonths ?? entry.defaultChronicityMonths, 1.0, 60.0);
  const edemaFactor = clamp(params.edemaFactor ?? entry.defaultEdemaFactor, 0.0, 1.0);
  const meanArterialPressureMmHg = clamp(params.meanArterialPressureMmHg ?? 90.0, 65.0, 120.0);

  const chronicityNorm = clamp((chronicityMonths - 1.0) / 59.0, 0.0, 1.0);

  let lesionVolumeMl = 0.0;
  let edemaVolumeMl = 0.0;
  let hydrocephalusVolumeMl = 0.0;
  let lesionRadiusMm = 0.0;
  let monroObstructionPct = 0.0;
  let aneurysmDomeDiameterMm = 0.0;
  let aneurysmNeckMm = 0.0;
  let aneurysmAspectRatio = 0.0;
  let stenosisPct = 0.0;
  let poiseuilleConductance = 1.0;

  // Stage 1: Disease-specific compartment volume loads & geometry
  if (code === 1) {
    // Tuberculum Sellae Meningioma
    lesionVolumeMl = 0.5 + 21.5 * powNonNeg(p, 1.45);
    lesionRadiusMm = Math.cbrt((3.0 * lesionVolumeMl * 1000.0) / (4.0 * Math.PI));
    edemaVolumeMl = lesionVolumeMl * 0.65 * edemaFactor;
    hydrocephalusVolumeMl = lesionVolumeMl > 16.0 ? (lesionVolumeMl - 16.0) * 0.35 : 0.0;
  } else if (code === 2) {
    // Intraventricular Tumor (Foramen of Monro)
    lesionVolumeMl = 0.4 + 14.6 * powNonNeg(p, 1.35);
    lesionRadiusMm = Math.cbrt((3.0 * lesionVolumeMl * 1000.0) / (4.0 * Math.PI));
    monroObstructionPct = clamp(100.0 * powNonNeg(p, 0.85), 0.0, 100.0);
    hydrocephalusVolumeMl = 48.0 * powNonNeg(p, 1.35) * (1.0 - 0.18 * chronicityNorm);
    edemaVolumeMl = (lesionVolumeMl * 0.35 + hydrocephalusVolumeMl * 0.25) * edemaFactor;
  } else if (code === 3) {
    // AComA Saccular Aneurysm
    aneurysmDomeDiameterMm = 3.0 + 19.0 * p;
    aneurysmNeckMm = 2.2 + 3.2 * powNonNeg(p, 0.7);
    aneurysmAspectRatio = aneurysmDomeDiameterMm / aneurysmNeckMm;
    lesionRadiusMm = aneurysmDomeDiameterMm * 0.5;
    lesionVolumeMl =
      ((4.0 / 3.0) * Math.PI * lesionRadiusMm * lesionRadiusMm * lesionRadiusMm) / 1000.0;
    edemaVolumeMl = lesionVolumeMl * 0.4 * edemaFactor;
  } else if (code === 4) {
    // Moyamoya ICA Terminus Stenosis & Collaterals
    stenosisPct = clamp(15.0 + 80.0 * p, 0.0, 95.0);
    const openFrac = (100.0 - stenosisPct) / 100.0;
    poiseuilleConductance = openFrac * openFrac * openFrac * openFrac;
    edemaVolumeMl = 4.5 * (p * p) * edemaFactor;
  }

  // Stage 2: Unified Monro-Kellie Compensation & Langfitt Pressure-Volume Equilibrium
  const totalVolumeLoadMl = lesionVolumeMl + edemaVolumeMl + hydrocephalusVolumeMl;
  const capCsfMl =
    (30.0 + 24.0 * chronicityNorm) * (1.0 - 0.55 * (monroObstructionPct / 100.0));
  const capVenMl = 14.0 + 10.0 * chronicityNorm;
  const elastancePerMl = 0.088 - 0.022 * chronicityNorm;

  const eq = evaluateLangfittEquilibrium(totalVolumeLoadMl, capCsfMl, capVenMl, elastancePerMl);
  const csfCompensatedMl = eq.csfCompensatedMl;
  const venousCompensatedMl = eq.venousCompensatedMl;
  const uncompensatedVolumeMl = eq.uncompensatedVolumeMl;
  const equilibriumIcpMmHg = eq.icpMmHg;

  const cppRaw = meanArterialPressureMmHg - equilibriumIcpMmHg;
  const cppMmHg = cppRaw > 0.0 ? cppRaw : 0.0;

  const csfCapDenom = capCsfMl > 1.0 ? capCsfMl : 1.0;
  const complianceReservePct = clamp(
    100.0 *
      Math.exp(-0.075 * (equilibriumIcpMmHg - PATHOLOGY_BASELINE_ICP_MMHG)) *
      (1.0 - 0.35 * (csfCompensatedMl / csfCapDenom)),
    0.0,
    100.0,
  );

  // Stage 3: Pathology-specific local anatomical, hemodynamic, & wall-stress effects
  const loadDenom = totalVolumeLoadMl > 1.0 ? totalVolumeLoadMl : 1.0;
  const uncompRatio = uncompensatedVolumeMl / loadDenom;

  let opticChiasmElevationMm = 0.0;
  let vascularDisplacementMm = 0.0;
  let midlineShiftAddedMm = 0.0;
  let ventricularScaleFactor = 1.0;
  let cerebrovascularReservePct = 100.0;
  let collateralRecruitmentPct = 0.0;
  let aneurysmWallStressKpa = 0.0;

  if (code === 1) {
    opticChiasmElevationMm = clamp(lesionRadiusMm * 0.58 * (0.4 + 0.6 * p), 0.0, 14.0);
    vascularDisplacementMm = clamp(lesionRadiusMm * 0.46, 0.0, 11.0);
    midlineShiftAddedMm = 0.0;
    ventricularScaleFactor = 1.0 + hydrocephalusVolumeMl / 55.0;
    cerebrovascularReservePct = clamp(100.0 - uncompRatio * 35.0, 20.0, 100.0);
    collateralRecruitmentPct = 0.0;
    aneurysmWallStressKpa = 0.0;
  } else if (code === 2) {
    ventricularScaleFactor = 1.0 + (hydrocephalusVolumeMl / 48.0) * 0.78;
    midlineShiftAddedMm = clamp(1.2 + 4.8 * p * (1.0 + 0.3 * edemaFactor), 0.0, 9.5);
    opticChiasmElevationMm = 0.0;
    vascularDisplacementMm = clamp(2.0 + 6.5 * p, 0.0, 10.0);
    cerebrovascularReservePct = clamp(
      100.0 - (equilibriumIcpMmHg - PATHOLOGY_BASELINE_ICP_MMHG) * 1.4,
      15.0,
      100.0,
    );
    collateralRecruitmentPct = 0.0;
    aneurysmWallStressKpa = 0.0;
  } else if (code === 3) {
    const pTransmuralRaw = meanArterialPressureMmHg - equilibriumIcpMmHg;
    const pTransmuralMmHg = pTransmuralRaw > 10.0 ? pTransmuralRaw : 10.0;
    const pTransmuralKpa = pTransmuralMmHg * MMHG_TO_KPA;
    const tRaw = 0.32 - 0.18 * p;
    const wallThicknessMm = tRaw > 0.08 ? tRaw : 0.08;
    aneurysmWallStressKpa = (pTransmuralKpa * (aneurysmDomeDiameterMm * 0.5)) / (2.0 * wallThicknessMm);
    const chiasmRaw = (aneurysmDomeDiameterMm - 8.0) * 0.45;
    opticChiasmElevationMm = clamp(chiasmRaw > 0.0 ? chiasmRaw : 0.0, 0.0, 7.5);
    vascularDisplacementMm = clamp(aneurysmDomeDiameterMm * 0.38, 0.0, 9.0);
    midlineShiftAddedMm = 0.0;
    ventricularScaleFactor = 1.0;
    cerebrovascularReservePct = clamp(100.0 - p * 18.0, 45.0, 100.0);
    collateralRecruitmentPct = 0.0;
  } else if (code === 4) {
    collateralRecruitmentPct = clamp(
      100.0 * powNonNeg(p, 0.9) * (0.55 + 0.45 * chronicityNorm),
      0.0,
      100.0,
    );
    cerebrovascularReservePct = clamp(
      100.0 - 92.0 * powNonNeg(p, 1.15) + 14.0 * chronicityNorm * p,
      5.0,
      100.0,
    );
    vascularDisplacementMm = clamp(1.5 + 4.5 * p, 0.0, 6.5);
    aneurysmWallStressKpa = 0.0;
    opticChiasmElevationMm = 0.0;
    midlineShiftAddedMm = 0.0;
    ventricularScaleFactor = 1.0;
  }

  let homeostasisCode: HomeostasisCode;
  if (
    equilibriumIcpMmHg < 18.0 &&
    complianceReservePct >= 45.0 &&
    cerebrovascularReservePct >= 40.0
  ) {
    homeostasisCode = 0;
  } else if (
    equilibriumIcpMmHg < 26.0 &&
    complianceReservePct >= 20.0 &&
    cerebrovascularReservePct >= 20.0
  ) {
    homeostasisCode = 1;
  } else {
    homeostasisCode = 2;
  }

  // Stage 4: 25-point Langfitt Pressure-Volume Curve (0..60 mL in 2.5 mL increments)
  const langfittCurve = new Array<LangfittCurvePoint>(PATHOLOGY_LANGFITT_POINTS);
  const langfittIcpMmHg = new Array<number>(PATHOLOGY_LANGFITT_POINTS);
  for (let i = 0; i < PATHOLOGY_LANGFITT_POINTS; i++) {
    const addedVolumeMl = i * PATHOLOGY_LANGFITT_STEP_ML;
    const pt = evaluateLangfittEquilibrium(addedVolumeMl, capCsfMl, capVenMl, elastancePerMl);
    langfittCurve[i] = { addedVolumeMl, icpMmHg: pt.icpMmHg };
    langfittIcpMmHg[i] = pt.icpMmHg;
  }

  return {
    pathologyCode: code,
    pathologyId: entry.id,
    pathologyName: entry.name,
    anchorSim3dMm: entry.anchorSim3dMm,
    params: {
      pathologyCode: code,
      pathologyId: entry.id,
      progression: p,
      chronicityMonths,
      edemaFactor,
      meanArterialPressureMmHg,
    },
    lesionVolumeMl,
    edemaVolumeMl,
    hydrocephalusVolumeMl,
    totalVolumeLoadMl,
    capCsfMl,
    capVenMl,
    csfCompensatedMl,
    venousCompensatedMl,
    uncompensatedVolumeMl,
    elastancePerMl,
    equilibriumIcpMmHg,
    cppMmHg,
    complianceReservePct,
    homeostasisCode,
    homeostasisState: HOMEOSTASIS_STATE_LABELS[homeostasisCode]!,
    lesionRadiusMm,
    monroObstructionPct,
    ventricularScaleFactor,
    midlineShiftAddedMm,
    opticChiasmElevationMm,
    vascularDisplacementMm,
    aneurysmDomeDiameterMm,
    aneurysmNeckMm,
    aneurysmAspectRatio,
    aneurysmWallStressKpa,
    stenosisPct,
    poiseuilleConductance,
    cerebrovascularReservePct,
    collateralRecruitmentPct,
    langfittCurve,
    langfittIcpMmHg,
  };
}
