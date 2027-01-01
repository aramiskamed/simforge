import type { Vec3 } from "./types";

/** Ghost Physics mechanical enforcement bitmask flags. */
export const BIOMECH_PHYS_SKULL = 0x01;
export const BIOMECH_PHYS_DURA = 0x02;
export const BIOMECH_PHYS_CSF = 0x04;
export const BIOMECH_PHYS_VESSELS = 0x08;
export const BIOMECH_PHYS_NERVES = 0x10;
export const BIOMECH_PHYS_ALL = 0x1f;

export const BIOMECH_NODE_COUNT = 36;
export const BIOMECH_PARENCHYMA_COUNT = 28;
export const BIOMECH_ITERATIONS = 20;
export const BIOMECH_METRIC_COUNT = 16;

export const BIOMECH_SKULL_CENTER: Vec3 = [0.0, 6.0, -16.0];
export const BIOMECH_SKULL_RADII: Vec3 = [73.5, 76.5, 92.0];
export const BIOMECH_SKULL_LIMIT = 0.985;
export const BIOMECH_SKULL_COMPLIANCE = 0.02;
export const BIOMECH_FORAMEN_MAGNUM_Y = -60.0;

const DEG_TO_RAD = 0.017453292519943295;
const RAD_TO_DEG = 57.29577951308232;

export type BiomechRegion = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type BiomechRegionName =
  | "cortex_l"
  | "cortex_r"
  | "midline_cingulate"
  | "uncus_l"
  | "uncus_r"
  | "deep_nuclei"
  | "brainstem"
  | "cerebellum_tonsil"
  | "vessel_anchor"
  | "nerve_anchor";

export const BIOMECH_REGION_NAMES: readonly BiomechRegionName[] = [
  "cortex_l",
  "cortex_r",
  "midline_cingulate",
  "uncus_l",
  "uncus_r",
  "deep_nuclei",
  "brainstem",
  "cerebellum_tonsil",
  "vessel_anchor",
  "nerve_anchor",
] as const;

export const BIOMECH_VESSEL_LABELS = [
  "Right MCA M1/M2 (Sylvian)",
  "Right ACA A2 (Falx)",
  "Right PCA P2 (Tentorial)",
  "Superior Bridging Vein (SSS)",
] as const;

export const BIOMECH_NERVE_LABELS = [
  "CN II Optic Chiasm",
  "CN III Right Oculomotor",
  "CN III Left Oculomotor",
  "CN VII/VIII CPA Complex",
] as const;

export interface BiomechNodeSpec {
  index: number;
  id: string;
  label: string;
  region: BiomechRegion;
  regionName: BiomechRegionName;
  rest: Vec3;
  invMass: number;
}

export interface BiomechParams {
  headPitchDeg: number;
  headRollDeg: number;
  csfDrainageFraction: number;
  parenchymaStiffnessKpa: number;
  physicsMask?: number;
}

export interface BiomechResult {
  params: Required<BiomechParams>;
  gravityVector: Vec3;
  bulkShiftVectorMm: Vec3;
  maxDisplacementMm: number;
  meanDisplacementMm: number;
  midlineShiftMm: number;
  subfalcineRiskPct: number;
  uncalNotchClearanceMm: number;
  uncalRiskPct: number;
  tonsillarDescentMm: number;
  tonsillarRiskPct: number;
  maxVascularKinkDeg: number;
  vesselOcclusionRiskPct: number;
  mostStrainedVesselIndex: number;
  mostStrainedVesselLabel: string;
  maxNerveStrainPct: number;
  mostStrainedNerveIndex: number;
  mostStrainedNerveLabel: string;
  csfCisternEffacementPct: number;
  monroKellieComplianceIndex: number;
  /** Flat 36*3 rest coordinates in Sim3D mm. */
  nodeRestPositions: number[];
  /** Flat 36*3 displacement vectors (deformed - rest) in Sim3D mm. */
  nodeDisplacements: number[];
}

export type SurgicalHeadPositionId =
  | "supine"
  | "sitting"
  | "prone"
  | "lateral-right-down"
  | "lateral-left-down"
  | "park-bench-3quarter";

export interface SurgicalHeadPositionPreset {
  id: SurgicalHeadPositionId;
  name: string;
  clinicalIndication: string;
  headPitchDeg: number;
  headRollDeg: number;
  expectedGravityVector: Vec3;
}

export interface SurgicalPositionSweepEntry {
  preset: SurgicalHeadPositionPreset;
  result: BiomechResult;
}

function makeNode(
  index: number,
  id: string,
  label: string,
  region: BiomechRegion,
  x: number,
  y: number,
  z: number,
  invMass: number,
): BiomechNodeSpec {
  return {
    index,
    id,
    label,
    region,
    regionName: BIOMECH_REGION_NAMES[region]!,
    rest: [x, y, z],
    invMass,
  };
}

/**
 * Canonical 36-node anatomical biomechanical lattice in SimForge 3D mm (MNI152 convention:
 * +X = Right, +Y = Superior/Vertex, +Z = Anterior/Frontal).
 * Shared verbatim with `packages/sim-blood/biomechanics.blood`.
 */
export const BIOMECH_LATTICE_NODES: readonly BiomechNodeSpec[] = [
  // 0..5: Left hemisphere cortical nodes
  makeNode(0, "cortex-l-frontal", "Left Frontal Pole", 0, -24.0, 26.0, 56.0, 1.0),
  makeNode(1, "cortex-l-temporal", "Left Temporal Lateral", 0, -62.0, -6.0, -8.0, 1.0),
  makeNode(2, "cortex-l-parietal", "Left Parietal Medial-Superior", 0, -6.0, 56.0, -24.0, 1.0),
  makeNode(3, "cortex-l-occipital", "Left Occipital-Tentorial", 0, -22.0, -15.0, -90.0, 1.0),
  makeNode(4, "cortex-l-motor", "Left Precentral Motor", 0, -44.0, 52.0, -4.0, 1.0),
  makeNode(5, "cortex-l-insula", "Left Insular Cortex", 0, -38.0, 6.0, 6.0, 1.0),

  // 6..11: Right hemisphere cortical nodes (mirror +X)
  makeNode(6, "cortex-r-frontal", "Right Frontal Pole", 1, 24.0, 26.0, 56.0, 1.0),
  makeNode(7, "cortex-r-temporal", "Right Temporal Lateral", 1, 62.0, -6.0, -8.0, 1.0),
  makeNode(8, "cortex-r-parietal", "Right Parietal Medial-Superior", 1, 6.0, 56.0, -24.0, 1.0),
  makeNode(9, "cortex-r-occipital", "Right Occipital-Tentorial", 1, 22.0, -15.0, -90.0, 1.0),
  makeNode(10, "cortex-r-motor", "Right Precentral Motor", 1, 44.0, 52.0, -4.0, 1.0),
  makeNode(11, "cortex-r-insula", "Right Insular Cortex", 1, 38.0, 6.0, 6.0, 1.0),

  // 12..15: Midline Cingulate / Septum Pellucidum (subfalcine corridor, y <= 22)
  makeNode(12, "midline-cingulate-l", "Left Anterior Cingulate", 2, -2.5, 22.0, 18.0, 1.0),
  makeNode(13, "midline-cingulate-r", "Right Anterior Cingulate", 2, 2.5, 22.0, 18.0, 1.0),
  makeNode(14, "midline-septum", "Septum Pellucidum", 2, 0.0, 16.0, 2.0, 1.0),
  makeNode(15, "midline-splenium", "Posterior Cingulate / Splenium", 2, 0.0, 14.0, -10.0, 1.0),

  // 16..17: Bilateral Medial Temporal Uncus (tentorial notch corridor)
  makeNode(16, "uncus-l", "Left Medial Temporal Uncus", 3, -21.0, -12.0, -8.0, 1.0),
  makeNode(17, "uncus-r", "Right Medial Temporal Uncus", 4, 21.0, -12.0, -8.0, 1.0),

  // 18..21: Deep Nuclei (Thalamus & Striatum)
  makeNode(18, "deep-thalamus-l", "Left Thalamus", 5, -12.0, 6.0, -16.0, 0.55),
  makeNode(19, "deep-thalamus-r", "Right Thalamus", 5, 12.0, 6.0, -16.0, 0.55),
  makeNode(20, "deep-striatum-l", "Left Striatum", 5, -24.0, 4.0, 2.0, 0.55),
  makeNode(21, "deep-striatum-r", "Right Striatum", 5, 24.0, 4.0, 2.0, 0.55),

  // 22..24: Brainstem (Midbrain, Pons, Medulla)
  makeNode(22, "brainstem-midbrain", "Midbrain", 6, 0.0, -14.0, -18.0, 0.35),
  makeNode(23, "brainstem-pons", "Pons", 6, 0.0, -28.0, -22.0, 0.35),
  makeNode(24, "brainstem-medulla", "Medulla Oblongata", 6, 0.0, -48.0, -32.0, 0.35),

  // 25..27: Cerebellum & Bilateral Cerebellar Tonsils
  makeNode(25, "cerebellum-vermis", "Cerebellar Vermis", 7, 0.0, -46.0, -54.0, 1.0),
  makeNode(26, "cerebellum-tonsil-l", "Left Cerebellar Tonsil", 7, -9.0, -51.0, -44.0, 1.0),
  makeNode(27, "cerebellum-tonsil-r", "Right Cerebellar Tonsil", 7, 9.0, -51.0, -44.0, 1.0),

  // 28..31: Vascular Kinking Segments
  makeNode(28, "vessel-mca-r", "Right MCA M1/M2 Sylvian Knee", 8, 34.0, -7.0, 8.0, 0.75),
  makeNode(29, "vessel-aca-r", "Right ACA A2 Pericallosal Arch", 8, 3.0, 26.0, 20.0, 0.75),
  makeNode(30, "vessel-pca-r", "Right PCA P2 Ambient Segment", 8, 15.0, -13.0, -20.0, 0.75),
  makeNode(31, "vessel-bridging-vein", "Superior Bridging Vein", 8, 14.0, 72.0, -10.0, 0.75),

  // 32..35: Cranial Nerve Strain Segments
  makeNode(32, "nerve-cn2-chiasm", "CN II Optic Chiasm", 9, 0.0, -13.0, 4.0, 0.45),
  makeNode(33, "nerve-cn3-r", "CN III Right Oculomotor Nerve", 9, 8.0, -16.5, -6.0, 0.45),
  makeNode(34, "nerve-cn3-l", "CN III Left Oculomotor Nerve", 9, -8.0, -16.5, -6.0, 0.45),
  makeNode(35, "nerve-cn7-8-r", "CN VII/VIII CPA Complex", 9, 21.0, -34.0, -28.0, 0.45),
] as const;

interface BiomechEdge {
  a: number;
  b: number;
  compliance: number;
  restLen: number;
}

const RAW_EDGES: readonly (readonly [number, number, number])[] = [
  // Left hemisphere intra-cortical (8)
  [0, 4, 0.08],
  [0, 5, 0.08],
  [4, 2, 0.08],
  [2, 3, 0.08],
  [1, 5, 0.08],
  [1, 3, 0.08],
  [1, 4, 0.08],
  [5, 2, 0.08],
  // Right hemisphere intra-cortical (8)
  [6, 10, 0.08],
  [6, 11, 0.08],
  [10, 8, 0.08],
  [8, 9, 0.08],
  [7, 11, 0.08],
  [7, 9, 0.08],
  [7, 10, 0.08],
  [11, 8, 0.08],
  // Cortico-midline & callosal coupling (12)
  [0, 12, 0.14],
  [4, 12, 0.14],
  [5, 14, 0.14],
  [2, 15, 0.14],
  [6, 13, 0.14],
  [10, 13, 0.14],
  [11, 14, 0.14],
  [8, 15, 0.14],
  [12, 13, 0.06],
  [12, 14, 0.06],
  [13, 14, 0.06],
  [14, 15, 0.06],
  // Deep nuclei & cortico-subcortical coupling (13)
  [5, 20, 0.10],
  [11, 21, 0.10],
  [20, 18, 0.10],
  [21, 19, 0.10],
  [18, 19, 0.10],
  [14, 18, 0.10],
  [14, 19, 0.10],
  [15, 18, 0.10],
  [15, 19, 0.10],
  [12, 20, 0.10],
  [13, 21, 0.10],
  [2, 18, 0.10],
  [8, 19, 0.10],
  // Medial temporal uncus coupling (8; ambient CSF cistern separates uncus from midbrain)
  [1, 16, 0.09],
  [5, 16, 0.09],
  [20, 16, 0.09],
  [18, 16, 0.09],
  [7, 17, 0.09],
  [11, 17, 0.09],
  [21, 17, 0.09],
  [19, 17, 0.09],
  // Brainstem & cerebellum / tonsils coupling (11)
  [18, 22, 0.07],
  [19, 22, 0.07],
  [22, 23, 0.07],
  [23, 24, 0.07],
  [23, 25, 0.07],
  [24, 25, 0.07],
  [24, 26, 0.07],
  [24, 27, 0.07],
  [25, 26, 0.07],
  [25, 27, 0.07],
  [26, 27, 0.07],
  // Parenchymal-to-vessel coupling (11)
  [7, 28, 0.12],
  [11, 28, 0.12],
  [21, 28, 0.12],
  [13, 29, 0.12],
  [12, 29, 0.12],
  [6, 29, 0.12],
  [17, 30, 0.12],
  [19, 30, 0.12],
  [22, 30, 0.12],
  [8, 31, 0.12],
  [10, 31, 0.12],
  // Parenchymal-to-nerve coupling (10)
  [14, 32, 0.15],
  [20, 32, 0.15],
  [21, 32, 0.15],
  [17, 33, 0.15],
  [22, 33, 0.15],
  [16, 34, 0.15],
  [22, 34, 0.15],
  [23, 35, 0.15],
  [27, 35, 0.15],
  [25, 35, 0.15],
] as const;

// Fixed skull-base / dural vascular roots matching nodes 28..31
const VESSEL_ROOTS: readonly Vec3[] = [
  [11.0, -12.0, 4.0], // 28: ICA terminus for Right MCA M1/M2
  [0.0, 15.0, 28.0], // 29: Subcallosal AComA / falx margin stem for Right ACA A2
  [0.0, -14.0, -16.0], // 30: Basilar apex / P1 for Right PCA P2
  [0.0, 77.0, -14.0], // 31: Superior Sagittal Sinus for Bridging Vein
];
const VESSEL_TETHER_COMPLIANCE: readonly number[] = [0.18, 0.16, 0.18, 0.14];

// Fixed skull-base foraminal anchors for cranial nerves 32..35 (two anchors each)
const NERVE_ROOT_A: readonly Vec3[] = [
  [-14.0, -16.0, 26.0], // 32: Left optic canal
  [3.5, -15.5, -14.0], // 33: Right midbrain CN III exit (rest)
  [-3.5, -15.5, -14.0], // 34: Left midbrain CN III exit (rest)
  [12.0, -34.0, -30.0], // 35: Right pons CN VII/VIII exit (rest)
];
const NERVE_ROOT_B: readonly Vec3[] = [
  [14.0, -16.0, 26.0], // 32: Right optic canal
  [12.0, -18.0, 6.0], // 33: Right cavernous sinus roof
  [-12.0, -18.0, 6.0], // 34: Left cavernous sinus roof
  [31.0, -34.0, -24.0], // 35: Right internal acoustic meatus (IAM)
];
const NERVE_TETHER_COMPLIANCE: readonly number[] = [0.15, 0.16, 0.16, 0.15];

function dist3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/** Precomputed flat rest arrays & edge rest lengths for fast deterministic solves. */
const REST_X = new Float64Array(BIOMECH_NODE_COUNT);
const REST_Y = new Float64Array(BIOMECH_NODE_COUNT);
const REST_Z = new Float64Array(BIOMECH_NODE_COUNT);
const INV_MASS = new Float64Array(BIOMECH_NODE_COUNT);
const REGION = new Uint8Array(BIOMECH_NODE_COUNT);
const IS_SUPRATENTORIAL = new Uint8Array(BIOMECH_NODE_COUNT);

for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
  const n = BIOMECH_LATTICE_NODES[i]!;
  REST_X[i] = n.rest[0];
  REST_Y[i] = n.rest[1];
  REST_Z[i] = n.rest[2];
  INV_MASS[i] = n.invMass;
  REGION[i] = n.region;
  const yt = tentoriumSurfaceY(n.rest[0], n.rest[2]);
  IS_SUPRATENTORIAL[i] =
    n.rest[1] > yt && n.region !== 6 && n.region !== 7 && n.region !== 9 ? 1 : 0;
}

const EDGES: readonly BiomechEdge[] = RAW_EDGES.map(([a, b, compliance]) => ({
  a,
  b,
  compliance,
  restLen: dist3(
    REST_X[a]!,
    REST_Y[a]!,
    REST_Z[a]!,
    REST_X[b]!,
    REST_Y[b]!,
    REST_Z[b]!,
  ),
}));

const VESSEL_REST_LEN = new Float64Array(4);
for (let v = 0; v < 4; v++) {
  const ni = 28 + v;
  const r = VESSEL_ROOTS[v]!;
  VESSEL_REST_LEN[v] = dist3(REST_X[ni]!, REST_Y[ni]!, REST_Z[ni]!, r[0], r[1], r[2]);
}

const NERVE_REST_LEN_A = new Float64Array(4);
const NERVE_REST_LEN_B = new Float64Array(4);
for (let n = 0; n < 4; n++) {
  const ni = 32 + n;
  const ra = NERVE_ROOT_A[n]!;
  const rb = NERVE_ROOT_B[n]!;
  NERVE_REST_LEN_A[n] = dist3(REST_X[ni]!, REST_Y[ni]!, REST_Z[ni]!, ra[0], ra[1], ra[2]);
  NERVE_REST_LEN_B[n] = dist3(REST_X[ni]!, REST_Y[ni]!, REST_Z[ni]!, rb[0], rb[1], rb[2]);
}

const REST_UNCUS_CN3_R_DIST = dist3(
  REST_X[17]!,
  REST_Y[17]!,
  REST_Z[17]!,
  REST_X[33]!,
  REST_Y[33]!,
  REST_Z[33]!,
);
const REST_UNCUS_CN3_L_DIST = dist3(
  REST_X[16]!,
  REST_Y[16]!,
  REST_Z[16]!,
  REST_X[34]!,
  REST_Y[34]!,
  REST_Z[34]!,
);

/**
 * Bilateral Tentorium Cerebelli oblique support surface `y_tent(x, z)` in Sim3D mm
 * (defined for `z < -12` and `|x| > 13.5`, leaving the anterior U-shaped tentorial incisura).
 */
export function tentoriumSurfaceY(x: number, z: number): number {
  return -8.0 - 0.14 * Math.abs(x) + 0.18 * (z + 44.0);
}

/**
 * Compute unit gravity vector in SimForge 3D mm from surgical head orientation `(headPitchDeg, headRollDeg)`.
 * - Supine (0, 0) -> [0, 0, -1] (posterior toward occiput)
 * - Sitting (90, 0) -> [0, -1, 0] (inferior toward foramen magnum)
 * - Prone (0, 180) -> [0, 0, +1] (anterior toward frontal bone)
 * - Right-down Lateral (0, +90) -> [+1, 0, 0] (toward right hemisphere)
 * - Left-down Lateral (0, -90) -> [-1, 0, 0] (toward left hemisphere)
 */
export function computeGravityVector(headPitchDeg: number, headRollDeg: number): Vec3 {
  const pr = headPitchDeg * DEG_TO_RAD;
  const rr = headRollDeg * DEG_TO_RAD;
  const cosPr = Math.cos(pr);
  const gx = Math.sin(rr) * cosPr;
  const gy = -Math.sin(pr);
  const gz = -Math.cos(rr) * cosPr;
  return [gx, gy, gz];
}

/** 6 canonical neurosurgical head positioning presets. */
export const SURGICAL_HEAD_POSITIONS: readonly SurgicalHeadPositionPreset[] = [
  {
    id: "supine",
    name: "Supine (Neutral)",
    clinicalIndication: "Frontal / Pterional / Anterior Cranial Fossa",
    headPitchDeg: 0.0,
    headRollDeg: 0.0,
    expectedGravityVector: [0.0, 0.0, -1.0],
  },
  {
    id: "sitting",
    name: "Sitting (Upright)",
    clinicalIndication: "Pineal / Supracerebellar Infratentorial / Posterior Fossa",
    headPitchDeg: 90.0,
    headRollDeg: 0.0,
    expectedGravityVector: [0.0, -1.0, 0.0],
  },
  {
    id: "prone",
    name: "Prone (Concorde)",
    clinicalIndication: "Midline Suboccipital / Occipital-Transtentorial",
    headPitchDeg: 0.0,
    headRollDeg: 180.0,
    expectedGravityVector: [0.0, 0.0, 1.0],
  },
  {
    id: "lateral-right-down",
    name: "Right Lateral Decubitus",
    clinicalIndication: "Left Temporal / Parietal / Interhemispheric Approach",
    headPitchDeg: 0.0,
    headRollDeg: 90.0,
    expectedGravityVector: [1.0, 0.0, 0.0],
  },
  {
    id: "lateral-left-down",
    name: "Left Lateral Decubitus",
    clinicalIndication: "Right Temporal / Sylvian / Interhemispheric Approach",
    headPitchDeg: 0.0,
    headRollDeg: -90.0,
    expectedGravityVector: [-1.0, 0.0, 0.0],
  },
  {
    id: "park-bench-3quarter",
    name: "Park-Bench (3/4 Lateral)",
    clinicalIndication: "Retrosigmoid / Cerebellopontine Angle / Far-Lateral",
    headPitchDeg: 20.0,
    headRollDeg: -60.0,
    expectedGravityVector: computeGravityVector(20.0, -60.0),
  },
] as const;

/**
 * Deterministic 20-iteration XPBD Monro-Kellie Cranial Biomechanics Solver.
 * Bit-exact / IEEE-754 parity with `packages/sim-blood/biomechanics.blood` (`sim_blood_solve_biomech`).
 */
export function solveCranialBiomechanics(params: BiomechParams): BiomechResult {
  const headPitchDeg = params.headPitchDeg;
  const headRollDeg = params.headRollDeg;
  const csfDrain = clamp(params.csfDrainageFraction, 0.0, 0.5);
  const stiffnessKpa = clamp(params.parenchymaStiffnessKpa, 0.8, 4.0);
  const physicsMask = (params.physicsMask ?? BIOMECH_PHYS_ALL) >>> 0;

  const hasSkull = (physicsMask & BIOMECH_PHYS_SKULL) !== 0;
  const hasDura = (physicsMask & BIOMECH_PHYS_DURA) !== 0;
  const hasCsf = (physicsMask & BIOMECH_PHYS_CSF) !== 0;
  const hasVessels = (physicsMask & BIOMECH_PHYS_VESSELS) !== 0;
  const hasNerves = (physicsMask & BIOMECH_PHYS_NERVES) !== 0;

  const [gx, gy, gz] = computeGravityVector(headPitchDeg, headRollDeg);

  const stiffnessFactor = 1.8 / stiffnessKpa;
  const buoyancyFactor = hasCsf ? 0.14 + 1.45 * csfDrain : 1.35;
  const vaultReleaseBoost = hasSkull ? 1.0 : 2.15;
  const gStep = 1.05 * stiffnessFactor * buoyancyFactor * vaultReleaseBoost;
  const kRestBase = hasSkull ? 0.085 : 0.065;

  const px = new Float64Array(BIOMECH_NODE_COUNT);
  const py = new Float64Array(BIOMECH_NODE_COUNT);
  const pz = new Float64Array(BIOMECH_NODE_COUNT);
  for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
    px[i] = REST_X[i]!;
    py[i] = REST_Y[i]!;
    pz[i] = REST_Z[i]!;
  }

  let skullContactAccum = 0.0;
  let duralContactAccum = 0.0;

  const edgeCount = EDGES.length;

  for (let iter = 0; iter < BIOMECH_ITERATIONS; iter++) {
    // 1. Gravity integration + soft arachnoid trabecular rest-tethering
    for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
      const w = INV_MASS[i]!;
      const reg = REGION[i]!;
      const kMul = reg === 6 ? 1.6 : reg === 5 ? 1.2 : 1.0;
      const kRest = kRestBase * kMul;

      let nx = px[i]! + w * gStep * gx;
      let ny = py[i]! + w * gStep * gy;
      let nz = pz[i]! + w * gStep * gz;

      nx += (REST_X[i]! - nx) * kRest;
      ny += (REST_Y[i]! - ny) * kRest;
      nz += (REST_Z[i]! - nz) * kRest;

      px[i] = nx;
      py[i] = ny;
      pz[i] = nz;
    }

    // 2. Structural parenchymal XPBD distance constraints
    for (let e = 0; e < edgeCount; e++) {
      const edge = EDGES[e]!;
      const a = edge.a;
      const b = edge.b;
      const dx = px[b]! - px[a]!;
      const dy = py[b]! - py[a]!;
      const dz = pz[b]! - pz[a]!;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > 1e-9) {
        const wa = INV_MASS[a]!;
        const wb = INV_MASS[b]!;
        const wSum = wa + wb;
        if (wSum > 1e-9) {
          const c = d - edge.restLen;
          const lam = -c / (wSum + edge.compliance);
          const corr = lam / d;
          px[a] = px[a]! - wa * corr * dx;
          py[a] = py[a]! - wa * corr * dy;
          pz[a] = pz[a]! - wa * corr * dz;
          px[b] = px[b]! + wb * corr * dx;
          py[b] = py[b]! + wb * corr * dy;
          pz[b] = pz[b]! + wb * corr * dz;
        }
      }
    }

    // 3. Vascular elastic tethering springs (nodes 28..31 anchored to fixed skull-base/dural roots)
    if (hasVessels) {
      for (let v = 0; v < 4; v++) {
        const ni = 28 + v;
        const root = VESSEL_ROOTS[v]!;
        const dx = px[ni]! - root[0];
        const dy = py[ni]! - root[1];
        const dz = pz[ni]! - root[2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > 1e-9) {
          const cRaw = d - VESSEL_REST_LEN[v]!;
          const c = cRaw > 0.0 ? cRaw : cRaw * 0.25;
          const w = INV_MASS[ni]!;
          const lam = -c / (w + VESSEL_TETHER_COMPLIANCE[v]!);
          const corr = lam / d;
          px[ni] = px[ni]! + w * corr * dx;
          py[ni] = py[ni]! + w * corr * dy;
          pz[ni] = pz[ni]! + w * corr * dz;
        }
      }
    }

    // 4. Cranial nerve foraminal tethering springs (nodes 32..35)
    if (hasNerves) {
      for (let n = 0; n < 4; n++) {
        const ni = 32 + n;
        const w = INV_MASS[ni]!;
        const comp = NERVE_TETHER_COMPLIANCE[n]!;

        const ra = NERVE_ROOT_A[n]!;
        const dxa = px[ni]! - ra[0];
        const dya = py[ni]! - ra[1];
        const dza = pz[ni]! - ra[2];
        const da = Math.sqrt(dxa * dxa + dya * dya + dza * dza);
        if (da > 1e-9) {
          const ca = da - NERVE_REST_LEN_A[n]!;
          const lama = -ca / (w + comp);
          const corra = lama / da;
          px[ni] = px[ni]! + w * corra * dxa;
          py[ni] = py[ni]! + w * corra * dya;
          pz[ni] = pz[ni]! + w * corra * dza;
        }

        const rb = NERVE_ROOT_B[n]!;
        const dxb = px[ni]! - rb[0];
        const dyb = py[ni]! - rb[1];
        const dzb = pz[ni]! - rb[2];
        const db = Math.sqrt(dxb * dxb + dyb * dyb + dzb * dzb);
        if (db > 1e-9) {
          const cb = db - NERVE_REST_LEN_B[n]!;
          const lamb = -cb / (w + comp);
          const corrb = lamb / db;
          px[ni] = px[ni]! + w * corrb * dxb;
          py[ni] = py[ni]! + w * corrb * dyb;
          pz[ni] = pz[ni]! + w * corrb * dzb;
        }
      }
    }

    // 5. Rigid Dural Partitions: Falx Cerebri & Bilateral Tentorium Cerebelli
    if (hasDura) {
      for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
        // Falx Cerebri at x = 0 for y > 26 and z in [-96, 60]
        if (py[i]! > 26.0 && pz[i]! >= -96.0 && pz[i]! <= 60.0) {
          if (REST_X[i]! < -2.0 && px[i]! > -1.0) {
            const pen = px[i]! - -1.0;
            px[i] = -1.0 + pen * 0.04;
            duralContactAccum += pen;
          } else if (REST_X[i]! > 2.0 && px[i]! < 1.0) {
            const pen = 1.0 - px[i]!;
            px[i] = 1.0 - pen * 0.04;
            duralContactAccum += pen;
          }
        }

        // Bilateral Tentorium Cerebelli oblique plane (z < -12, |x| > 13.5)
        if (pz[i]! < -12.0 && Math.abs(px[i]!) > 13.5) {
          const yt = tentoriumSurfaceY(px[i]!, pz[i]!);
          if (IS_SUPRATENTORIAL[i] === 1) {
            if (py[i]! < yt + 1.0) {
              const pen = yt + 1.0 - py[i]!;
              py[i] = yt + 1.0 - pen * 0.04;
              duralContactAccum += pen;
            }
          } else if (REGION[i] === 7) {
            if (py[i]! > yt - 1.0) {
              const pen = py[i]! - (yt - 1.0);
              py[i] = yt - 1.0 + pen * 0.04;
              duralContactAccum += pen;
            }
          }
        }
      }

      // Medial tentorial incisura funneling of temporal uncus nodes (16, 17)
      const uncusDropL = REST_Y[16]! - py[16]!;
      if (uncusDropL > 0.3) {
        px[16] = px[16]! + 0.06 * uncusDropL;
      }
      const uncusDropR = REST_Y[17]! - py[17]!;
      if (uncusDropR > 0.3) {
        px[17] = px[17]! - 0.06 * uncusDropR;
      }
    }

    // 6. Rigid Skull Inner Vault Ellipsoid Projection (Monro-Kellie containment)
    if (hasSkull) {
      for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
        const nx = (px[i]! - BIOMECH_SKULL_CENTER[0]) / BIOMECH_SKULL_RADII[0];
        const ny = (py[i]! - BIOMECH_SKULL_CENTER[1]) / BIOMECH_SKULL_RADII[1];
        const nz = (pz[i]! - BIOMECH_SKULL_CENTER[2]) / BIOMECH_SKULL_RADII[2];
        const rNorm = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (rNorm > BIOMECH_SKULL_LIMIT) {
          const excess = rNorm - BIOMECH_SKULL_LIMIT;
          const targetR = BIOMECH_SKULL_LIMIT + excess * BIOMECH_SKULL_COMPLIANCE;
          const scale = targetR / rNorm;
          px[i] = BIOMECH_SKULL_CENTER[0] + nx * scale * BIOMECH_SKULL_RADII[0];
          py[i] = BIOMECH_SKULL_CENTER[1] + ny * scale * BIOMECH_SKULL_RADII[1];
          pz[i] = BIOMECH_SKULL_CENTER[2] + nz * scale * BIOMECH_SKULL_RADII[2];
          skullContactAccum += excess * 78.0;
        }
      }
    }
  }

  // ── Compute Deterministic Clinical-Engineering Telemetry ───────────────────────

  const nodeRestPositions = new Array<number>(BIOMECH_NODE_COUNT * 3);
  const nodeDisplacements = new Array<number>(BIOMECH_NODE_COUNT * 3);

  let sumDx = 0.0;
  let sumDy = 0.0;
  let sumDz = 0.0;
  let sumDispMag = 0.0;
  let maxDisplacementMm = 0.0;

  for (let i = 0; i < BIOMECH_NODE_COUNT; i++) {
    const rx = REST_X[i]!;
    const ry = REST_Y[i]!;
    const rz = REST_Z[i]!;
    const dx = px[i]! - rx;
    const dy = py[i]! - ry;
    const dz = pz[i]! - rz;
    const mag = Math.sqrt(dx * dx + dy * dy + dz * dz);

    const o = i * 3;
    nodeRestPositions[o] = rx;
    nodeRestPositions[o + 1] = ry;
    nodeRestPositions[o + 2] = rz;
    nodeDisplacements[o] = dx;
    nodeDisplacements[o + 1] = dy;
    nodeDisplacements[o + 2] = dz;

    if (mag > maxDisplacementMm) {
      maxDisplacementMm = mag;
    }
    if (i < BIOMECH_PARENCHYMA_COUNT) {
      sumDx += dx;
      sumDy += dy;
      sumDz += dz;
      sumDispMag += mag;
    }
  }

  const bulkShiftX = sumDx / BIOMECH_PARENCHYMA_COUNT;
  const bulkShiftY = sumDy / BIOMECH_PARENCHYMA_COUNT;
  const bulkShiftZ = sumDz / BIOMECH_PARENCHYMA_COUNT;
  const meanDisplacementMm = sumDispMag / BIOMECH_PARENCHYMA_COUNT;

  // Subfalcine Midline Shift (nodes 12..15)
  let midlineShiftMm = 0.0;
  for (let i = 12; i <= 15; i++) {
    const s = Math.abs(px[i]! - REST_X[i]!);
    if (s > midlineShiftMm) {
      midlineShiftMm = s;
    }
  }
  const subfalcineRiskPct = clamp(midlineShiftMm * 10.0, 0.0, 100.0);

  // Uncal / Transtentorial Notch Clearance (nodes 16, 17 vs tentorial notch & midbrain borders)
  const dLNotch = dist3(px[16]!, py[16]!, pz[16]!, -11.0, -15.0, -14.0) - 5.0;
  const dLMidbrain =
    dist3(px[16]!, py[16]!, pz[16]!, px[22]! - 11.0, py[22]! - 1.0, pz[22]! + 4.0) - 5.0;
  const dRNotch = dist3(px[17]!, py[17]!, pz[17]!, 11.0, -15.0, -14.0) - 5.0;
  const dRMidbrain =
    dist3(px[17]!, py[17]!, pz[17]!, px[22]! + 11.0, py[22]! - 1.0, pz[22]! + 4.0) - 5.0;

  let minUncalClear = dLNotch;
  if (dLMidbrain < minUncalClear) minUncalClear = dLMidbrain;
  if (dRNotch < minUncalClear) minUncalClear = dRNotch;
  if (dRMidbrain < minUncalClear) minUncalClear = dRMidbrain;
  const uncalNotchClearanceMm = minUncalClear > 0.0 ? minUncalClear : 0.0;
  const uncalRiskPct = clamp(((7.0 - uncalNotchClearanceMm) / 5.5) * 100.0, 0.0, 100.0);

  // Foramen Magnum Tonsillar Descent (nodes 26, 27 relative to rest & y = -60 mm foramen plane)
  const descentL = REST_Y[26]! - py[26]!;
  const descentR = REST_Y[27]! - py[27]!;
  const rawDescent = descentL > descentR ? descentL : descentR;
  const tonsillarDescentMm = rawDescent > 0.0 ? rawDescent : 0.0;
  const tonsillarRiskPct = clamp((tonsillarDescentMm / 9.0) * 100.0, 0.0, 100.0);

  // Vascular Kinking (nodes 28..31 angular deflection relative to fixed skull-base/dural roots)
  let maxVascularKinkDeg = 0.0;
  let mostStrainedVesselIndex = 0;
  for (let v = 0; v < 4; v++) {
    const ni = 28 + v;
    const root = VESSEL_ROOTS[v]!;
    const v0x = REST_X[ni]! - root[0];
    const v0y = REST_Y[ni]! - root[1];
    const v0z = REST_Z[ni]! - root[2];
    const v1x = px[ni]! - root[0];
    const v1y = py[ni]! - root[1];
    const v1z = pz[ni]! - root[2];
    const len0 = Math.sqrt(v0x * v0x + v0y * v0y + v0z * v0z);
    const len1 = Math.sqrt(v1x * v1x + v1y * v1y + v1z * v1z);
    let kinkDeg = 0.0;
    if (len0 > 1e-9 && len1 > 1e-9) {
      const cosA = clamp((v0x * v1x + v0y * v1y + v0z * v1z) / (len0 * len1), -1.0, 1.0);
      kinkDeg = Math.acos(cosA) * RAD_TO_DEG;
    }
    if (kinkDeg > maxVascularKinkDeg) {
      maxVascularKinkDeg = kinkDeg;
      mostStrainedVesselIndex = v;
    }
  }
  const vesselOcclusionRiskPct = clamp((maxVascularKinkDeg / 45.0) * 100.0, 0.0, 100.0);

  // Cranial Nerve Strain (nodes 32..35 axial stretch + CN III uncal impingement)
  let maxNerveStrainPct = 0.0;
  let mostStrainedNerveIndex = 0;

  // 0: CN II Optic Chiasm (node 32)
  {
    const l0 = NERVE_REST_LEN_A[0]! + NERVE_REST_LEN_B[0]!;
    const l1 =
      dist3(px[32]!, py[32]!, pz[32]!, -14.0, -16.0, 26.0) +
      dist3(px[32]!, py[32]!, pz[32]!, 14.0, -16.0, 26.0);
    const strain = (Math.abs(l1 - l0) / l0) * 100.0;
    if (strain > maxNerveStrainPct) {
      maxNerveStrainPct = strain;
      mostStrainedNerveIndex = 0;
    }
  }

  // 1: CN III Right Oculomotor (node 33, midbrain exit -> cavernous roof + right uncal impingement)
  {
    const mbRx = px[22]! + 3.5;
    const mbRy = py[22]! - 1.5;
    const mbRz = pz[22]! + 4.0;
    const l0 = NERVE_REST_LEN_A[1]! + NERVE_REST_LEN_B[1]!;
    const l1 =
      dist3(px[33]!, py[33]!, pz[33]!, mbRx, mbRy, mbRz) +
      dist3(px[33]!, py[33]!, pz[33]!, 12.0, -18.0, 6.0);
    const axial = (Math.abs(l1 - l0) / l0) * 100.0;
    const curUncusDist = dist3(px[17]!, py[17]!, pz[17]!, px[33]!, py[33]!, pz[33]!);
    const impinge =
      curUncusDist < REST_UNCUS_CN3_R_DIST
        ? ((REST_UNCUS_CN3_R_DIST - curUncusDist) / REST_UNCUS_CN3_R_DIST) * 28.0
        : 0.0;
    const strain = axial + impinge;
    if (strain > maxNerveStrainPct) {
      maxNerveStrainPct = strain;
      mostStrainedNerveIndex = 1;
    }
  }

  // 2: CN III Left Oculomotor (node 34, midbrain exit -> cavernous roof + left uncal impingement)
  {
    const mbLx = px[22]! - 3.5;
    const mbLy = py[22]! - 1.5;
    const mbLz = pz[22]! + 4.0;
    const l0 = NERVE_REST_LEN_A[2]! + NERVE_REST_LEN_B[2]!;
    const l1 =
      dist3(px[34]!, py[34]!, pz[34]!, mbLx, mbLy, mbLz) +
      dist3(px[34]!, py[34]!, pz[34]!, -12.0, -18.0, 6.0);
    const axial = (Math.abs(l1 - l0) / l0) * 100.0;
    const curUncusDist = dist3(px[16]!, py[16]!, pz[16]!, px[34]!, py[34]!, pz[34]!);
    const impinge =
      curUncusDist < REST_UNCUS_CN3_L_DIST
        ? ((REST_UNCUS_CN3_L_DIST - curUncusDist) / REST_UNCUS_CN3_L_DIST) * 28.0
        : 0.0;
    const strain = axial + impinge;
    if (strain > maxNerveStrainPct) {
      maxNerveStrainPct = strain;
      mostStrainedNerveIndex = 2;
    }
  }

  // 3: CN VII/VIII CPA Complex (node 35, pons exit -> IAM)
  {
    const ponsX = px[23]! + 12.0;
    const ponsY = py[23]! - 6.0;
    const ponsZ = pz[23]! - 8.0;
    const l0 = NERVE_REST_LEN_A[3]! + NERVE_REST_LEN_B[3]!;
    const l1 =
      dist3(px[35]!, py[35]!, pz[35]!, ponsX, ponsY, ponsZ) +
      dist3(px[35]!, py[35]!, pz[35]!, 31.0, -34.0, -24.0);
    const strain = (Math.abs(l1 - l0) / l0) * 100.0;
    if (strain > maxNerveStrainPct) {
      maxNerveStrainPct = strain;
      mostStrainedNerveIndex = 3;
    }
  }

  // CSF Cistern Effacement & Monro-Kellie Compliance Index
  const avgSkullContact = skullContactAccum / BIOMECH_ITERATIONS;
  const avgDuralContact = duralContactAccum / BIOMECH_ITERATIONS;
  const uncalCisternRatio = clamp((7.042 - uncalNotchClearanceMm) / 7.042, 0.0, 1.0);
  const tonsillarCisternRatio = clamp(tonsillarDescentMm / 9.0, 0.0, 1.0);

  const drainTerm = hasCsf ? (csfDrain / 0.5) * 58.0 : 85.0;
  const vaultCompressionTerm = clamp(
    avgSkullContact * 3.5 +
      avgDuralContact * 2.5 +
      uncalCisternRatio * 22.0 +
      tonsillarCisternRatio * 14.0,
    0.0,
    42.0,
  );
  const csfCisternEffacementPct = clamp(drainTerm + vaultCompressionTerm, 0.0, 100.0);

  const herniationLoad =
    0.35 * subfalcineRiskPct + 0.35 * uncalRiskPct + 0.3 * tonsillarRiskPct;
  const skullPenalty = hasSkull ? clamp(avgSkullContact * 4.0, 0.0, 25.0) : 0.0;
  const monroKellieComplianceIndex = clamp(
    100.0 - 0.55 * csfCisternEffacementPct - 0.4 * herniationLoad - skullPenalty,
    0.0,
    100.0,
  );

  return {
    params: {
      headPitchDeg,
      headRollDeg,
      csfDrainageFraction: csfDrain,
      parenchymaStiffnessKpa: stiffnessKpa,
      physicsMask,
    },
    gravityVector: [gx, gy, gz],
    bulkShiftVectorMm: [bulkShiftX, bulkShiftY, bulkShiftZ],
    maxDisplacementMm,
    meanDisplacementMm,
    midlineShiftMm,
    subfalcineRiskPct,
    uncalNotchClearanceMm,
    uncalRiskPct,
    tonsillarDescentMm,
    tonsillarRiskPct,
    maxVascularKinkDeg,
    vesselOcclusionRiskPct,
    mostStrainedVesselIndex,
    mostStrainedVesselLabel: BIOMECH_VESSEL_LABELS[mostStrainedVesselIndex]!,
    maxNerveStrainPct,
    mostStrainedNerveIndex,
    mostStrainedNerveLabel: BIOMECH_NERVE_LABELS[mostStrainedNerveIndex]!,
    csfCisternEffacementPct,
    monroKellieComplianceIndex,
    nodeRestPositions,
    nodeDisplacements,
  };
}

/**
 * Evaluate all 6 canonical surgical head positions under a shared biomechanical configuration.
 */
export function sweepSurgicalPositions(
  baseParams: Partial<Omit<BiomechParams, "headPitchDeg" | "headRollDeg">> = {},
): SurgicalPositionSweepEntry[] {
  const csfDrainageFraction = baseParams.csfDrainageFraction ?? 0.35;
  const parenchymaStiffnessKpa = baseParams.parenchymaStiffnessKpa ?? 1.8;
  const physicsMask = baseParams.physicsMask ?? BIOMECH_PHYS_ALL;

  return SURGICAL_HEAD_POSITIONS.map((preset) => ({
    preset,
    result: solveCranialBiomechanics({
      headPitchDeg: preset.headPitchDeg,
      headRollDeg: preset.headRollDeg,
      csfDrainageFraction,
      parenchymaStiffnessKpa,
      physicsMask,
    }),
  }));
}
