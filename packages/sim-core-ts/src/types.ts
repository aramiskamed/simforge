export type Vec3 = [number, number, number];

export type StructureCategory =
  | "vessel"
  | "tract"
  | "ventricle"
  | "skull_boundary";

export type AvoidanceShape = "sphere" | "capsule";

export interface AvoidanceStructureBase {
  id: string;
  name: string;
  category: StructureCategory;
  radiusMm: number;
  color: string;
  opacity: number;
  penaltyWeight: number;
}

export interface SphereAvoidanceStructure extends AvoidanceStructureBase {
  shape: "sphere";
  center: Vec3;
}

export interface CapsuleAvoidanceStructure extends AvoidanceStructureBase {
  shape: "capsule";
  a: Vec3;
  b: Vec3;
}

export type AvoidanceStructure =
  | SphereAvoidanceStructure
  | CapsuleAvoidanceStructure;

export interface TargetSphere {
  id: string;
  name: string;
  center: Vec3;
  radiusMm: number;
  color: string;
}

export interface SkullBoundary {
  center: Vec3;
  radiusMm: number;
  minY: number;
  color: string;
  opacity: number;
  label: string;
}

/**
 * Spherical entry coordinates on the upper cranial skull hemisphere.
 * - thetaDeg: polar angle from the superior +Y axis in [0, 90] degrees.
 * - phiDeg: azimuth angle in the XZ plane in [-180, 180] degrees
 *   (0 deg = +X right, 90 deg = +Z anterior, -90 deg = -Z posterior, ±180 deg = -X left).
 */
export interface SphericalEntry {
  thetaDeg: number;
  phiDeg: number;
}

export type PhantomId =
  | "phantom-sylvian"
  | "phantom-skullbase"
  | "phantom-ventricular";

export interface PerturbationParams {
  cannulaRadiusMm: number;
  safetyMarginMm: number;
  numSamples: number;
  sigmaEntryMm: number;
  sigmaAngleDeg: number;
  brainShiftMeanMm: number;
  brainShiftVector: Vec3;
  seed: number;
}

export interface SyntheticPhantom {
  id: PhantomId;
  name: string;
  subtitle: string;
  atlasLabel: string;
  description: string;
  skullBoundary: SkullBoundary;
  target: TargetSphere;
  structures: AvoidanceStructure[];
  naiveEntrySpherical: SphericalEntry;
  naiveEntryPoint: Vec3;
  recommendedSafeSpherical: SphericalEntry;
  defaultParams: PerturbationParams;
}

export interface CorridorRequest {
  phantomId: PhantomId;
  entryPoint: Vec3;
  targetPoint: Vec3;
  cannulaRadiusMm: number;
  safetyMarginMm: number;
  numSamples: number;
  sigmaEntryMm: number;
  sigmaAngleDeg: number;
  brainShiftMeanMm: number;
  brainShiftVector: Vec3;
  seed: number;
  /** Maximum total representative rays returned in safe/colliding Float32Arrays (default 400). */
  maxVisualRays?: number;
}

export interface DeterministicEvaluation {
  collision: boolean;
  /** Minimum effective clearance (raw SDF - cannulaRadiusMm - safetyMarginMm). Positive means clear. */
  minClearanceMm: number;
  closestStructureId: string | null;
  closestStructureName: string | null;
  closestCategory: StructureCategory | null;
  pathLengthMm: number;
  minClearanceByStructure: Record<string, number>;
}

export type FailureFactor =
  | "brain_shift"
  | "entry_registration"
  | "angular_error"
  | "nominal_geometry"
  | "none";

export interface FailureFactorShares {
  brain_shift: number;
  entry_registration: number;
  angular_error: number;
}

export interface MonteCarloResult {
  phantomId: PhantomId;
  entryPoint: Vec3;
  entrySpherical: SphericalEntry;
  targetPoint: Vec3;
  numSamples: number;
  seed: number;
  collisionCount: number;
  /** Fraction of perturbed samples that breached cannulaRadiusMm + safetyMarginMm [0, 1]. */
  collisionProbTotal: number;
  /** Fraction of perturbed samples that breached each structure id [0, 1]. */
  collisionProbByStructure: Record<string, number>;
  /** Fraction of perturbed samples that breached at least one structure of each category [0, 1]. */
  collisionProbByCategory: Record<StructureCategory, number>;
  /** 5th percentile of per-sample minimum effective clearance (95% confidence lower bound, mm). */
  minDistanceP95Mm: number;
  /** Nominal Euclidean distance from entryPoint to targetPoint (mm). */
  pathLengthMm: number;
  dominantFailureFactor: FailureFactor;
  failureFactorShares: FailureFactorShares;
  elapsedMs: number;
  deterministicCollision: boolean;
  deterministicMinClearanceMm: number;
  safeRayCount: number;
  collidingRayCount: number;
  /** Packed line segment endpoints [x0,y0,z0, x1,y1,z1, ...] for Three.js LineSegments. */
  safeLinePositions: Float32Array;
  /** Packed line segment endpoints [x0,y0,z0, x1,y1,z1, ...] for Three.js LineSegments. */
  collidingLinePositions: Float32Array;
}

export interface CandidateCorridor {
  id: string;
  label: string;
  thetaDeg: number;
  phiDeg: number;
  entryPoint: Vec3;
  rationale: string;
  expectedBenefit?: string;
  result?: MonteCarloResult;
}

export interface CompiledConstraints {
  objectiveWeights: {
    collisionRisk: number;
    pathLength: number;
    clearanceMargin: number;
  };
  targetCollisionProbMax: number;
  cannulaRadiusMm: number;
  safetyMarginMm: number;
  sigmaEntryMm: number;
  sigmaAngleDeg: number;
  brainShiftMeanMm: number;
  brainShiftVector: Vec3;
  categoryWeights: Record<StructureCategory, number>;
  rationale: string;
}

export interface RedTeamScenario {
  id: string;
  name: string;
  description: string;
  sigmaEntryMm: number;
  sigmaAngleDeg: number;
  brainShiftMeanMm: number;
  brainShiftVector: Vec3;
  safetyMarginMm?: number;
}

export interface RedTeamScenarioResult {
  scenario: RedTeamScenario;
  result: MonteCarloResult;
  passed: boolean;
}

export interface RobustnessCertificate {
  certificateId: string;
  generatedAtIso: string;
  disclaimer: string;
  phantomId: PhantomId;
  phantomName: string;
  atlasLabel: string;
  nominalEntrySpherical: SphericalEntry;
  nominalEntryPoint: Vec3;
  targetPoint: Vec3;
  baselineCollisionProb: number;
  optimizedCollisionProb: number;
  optimizedMinDistanceP95Mm: number;
  pathLengthMm: number;
  redTeamResults: RedTeamScenarioResult[];
  overallStatus: "PASS" | "CONDITIONAL_PASS" | "FAIL";
  summary: string;
}
