import type {
  AvoidanceStructure,
  DeterministicEvaluation,
  SphericalEntry,
  StructureCategory,
  SyntheticPhantom,
  Vec3,
} from "./types";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Analytical Signed Distance Field for a sphere in millimeters.
 * Negative inside, zero on surface, positive outside.
 */
export function sdSphere(p: Vec3, center: Vec3, radiusMm: number): number {
  const dx = p[0] - center[0];
  const dy = p[1] - center[1];
  const dz = p[2] - center[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - radiusMm;
}

/**
 * Analytical Signed Distance Field for a capsule (line segment AB with radius) in millimeters.
 * Negative inside, zero on surface, positive outside.
 */
export function sdCapsule(p: Vec3, a: Vec3, b: Vec3, radiusMm: number): number {
  const pax = p[0] - a[0];
  const pay = p[1] - a[1];
  const paz = p[2] - a[2];

  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];

  const baDotBa = bax * bax + bay * bay + baz * baz;
  let h = 0;
  if (baDotBa > 1e-12) {
    h = (pax * bax + pay * bay + paz * baz) / baDotBa;
    if (h < 0) h = 0;
    else if (h > 1) h = 1;
  }

  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - radiusMm;
}

/**
 * Evaluate the analytical SDF of any AvoidanceStructure at point p.
 */
export function sdStructure(p: Vec3, structure: AvoidanceStructure): number {
  if (structure.shape === "sphere") {
    return sdSphere(p, structure.center, structure.radiusMm);
  }
  return sdCapsule(p, structure.a, structure.b, structure.radiusMm);
}

/**
 * Convert spherical entry coordinates (thetaDeg, phiDeg) to a 3D point on the
 * upper cranial skull hemisphere centered at skullCenter (default [0, 0, 0]).
 *
 * - thetaDeg is clamped to [0, 90] degrees (polar angle from +Y superior vertex).
 * - phiDeg is azimuth in the XZ plane in degrees (0 = +X, 90 = +Z, -90 = -Z, ±180 = -X).
 */
export function sphericalToEntryPoint(
  thetaDeg: number,
  phiDeg: number,
  skullRadiusMm = 80,
  skullCenter: Vec3 = [0, 0, 0],
): Vec3 {
  const clampedTheta = Math.max(0, Math.min(90, thetaDeg));
  const theta = clampedTheta * DEG_TO_RAD;
  const phi = phiDeg * DEG_TO_RAD;

  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  return [
    skullCenter[0] + skullRadiusMm * sinTheta * Math.cos(phi),
    skullCenter[1] + skullRadiusMm * cosTheta,
    skullCenter[2] + skullRadiusMm * sinTheta * Math.sin(phi),
  ];
}

/**
 * Convert a 3D skull entry point back to spherical coordinates (thetaDeg, phiDeg).
 */
export function entryPointToSpherical(
  point: Vec3,
  skullCenter: Vec3 = [0, 0, 0],
): SphericalEntry & { radiusMm: number } {
  const dx = point[0] - skullCenter[0];
  const dy = point[1] - skullCenter[1];
  const dz = point[2] - skullCenter[2];
  const r = Math.sqrt(dx * dx + dy * dy + dz * dz);

  if (r < 1e-9) {
    return { thetaDeg: 0, phiDeg: 0, radiusMm: 0 };
  }

  const cosTheta = Math.max(-1, Math.min(1, dy / r));
  const thetaDeg = Math.acos(cosTheta) * RAD_TO_DEG;
  const phiDeg = Math.atan2(dz, dx) * RAD_TO_DEG;

  return { thetaDeg, phiDeg, radiusMm: r };
}

/**
 * Euclidean distance between two 3D points (mm).
 */
export function distanceVec3(a: Vec3, b: Vec3): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Evaluate a straight-line deterministic corridor along `steps` sample points (default 25)
 * from `entryPoint` to `targetPoint` against all avoidance structures in `phantom`.
 */
export function evaluateDeterministicCorridor(
  phantom: SyntheticPhantom,
  entryPoint: Vec3,
  targetPoint: Vec3,
  cannulaRadiusMm: number,
  safetyMarginMm: number,
  steps = 25,
): DeterministicEvaluation {
  const threshold = cannulaRadiusMm + safetyMarginMm;
  const pathLengthMm = distanceVec3(entryPoint, targetPoint);
  const structures = phantom.structures;

  let minClearanceMm = Number.POSITIVE_INFINITY;
  let closestStructureId: string | null = null;
  let closestStructureName: string | null = null;
  let closestCategory: StructureCategory | null = null;

  const minClearanceByStructure: Record<string, number> = {};
  for (let s = 0; s < structures.length; s++) {
    minClearanceByStructure[structures[s]!.id] = Number.POSITIVE_INFINITY;
  }

  const denom = steps > 1 ? steps - 1 : 1;
  const p: Vec3 = [0, 0, 0];

  for (let i = 0; i < steps; i++) {
    const t = i / denom;
    p[0] = entryPoint[0] + (targetPoint[0] - entryPoint[0]) * t;
    p[1] = entryPoint[1] + (targetPoint[1] - entryPoint[1]) * t;
    p[2] = entryPoint[2] + (targetPoint[2] - entryPoint[2]) * t;

    for (let s = 0; s < structures.length; s++) {
      const struct = structures[s]!;
      const clearance = sdStructure(p, struct) - threshold;
      if (clearance < minClearanceByStructure[struct.id]!) {
        minClearanceByStructure[struct.id] = clearance;
      }
      if (clearance < minClearanceMm) {
        minClearanceMm = clearance;
        closestStructureId = struct.id;
        closestStructureName = struct.name;
        closestCategory = struct.category;
      }
    }
  }

  return {
    collision: minClearanceMm <= 0,
    minClearanceMm,
    closestStructureId,
    closestStructureName,
    closestCategory,
    pathLengthMm,
    minClearanceByStructure,
  };
}
