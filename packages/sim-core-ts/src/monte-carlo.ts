import { getPhantomById } from "./phantoms";
import { entryPointToSpherical, evaluateDeterministicCorridor } from "./sdf";
import type {
  AvoidanceStructure,
  CorridorRequest,
  FailureFactor,
  MonteCarloResult,
  StructureCategory,
  SyntheticPhantom,
} from "./types";

const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const SAMPLE_POINTS_ALONG_RAY = 25;
const INV_STEPS = 1 / (SAMPLE_POINTS_ALONG_RAY - 1);
const BRAIN_SHIFT_CV = 0.3; // 30% relative standard deviation on brain shift magnitude

const CATEGORY_TO_INDEX: Record<StructureCategory, number> = {
  vessel: 0,
  tract: 1,
  ventricle: 2,
  skull_boundary: 3,
};

/**
 * Deterministic 32-bit PRNG (Mulberry32) with Box-Muller standard normal generator.
 * Pure scalar state; zero allocations during sampling.
 */
export class SeededRng {
  private state: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed: number) {
    this.state = (seed | 0) === 0 ? 0x6d2b79f5 : seed | 0;
  }

  /** Uniform float in [0, 1). */
  nextUniform(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Standard Gaussian N(0, 1) using Box-Muller transform. */
  nextGaussian(): number {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }

    let u1 = this.nextUniform();
    if (u1 < 1e-12) u1 = 1e-12;
    const u2 = this.nextUniform();

    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const angle = TWO_PI * u2;
    this.spare = mag * Math.sin(angle);
    this.hasSpare = true;
    return mag * Math.cos(angle);
  }
}

/**
 * Structure-of-Arrays (SoA) flattened representation of a phantom's avoidance structures
 * for cache-friendly, zero-allocation hot-loop SDF evaluation.
 */
interface PackedStructures {
  count: number;
  isSphere: Uint8Array;
  categoryIdx: Uint8Array;
  ax: Float64Array;
  ay: Float64Array;
  az: Float64Array;
  bax: Float64Array;
  bay: Float64Array;
  baz: Float64Array;
  invBaDotBa: Float64Array;
  radius: Float64Array;
}

function packStructures(structures: readonly AvoidanceStructure[]): PackedStructures {
  const count = structures.length;
  const isSphere = new Uint8Array(count);
  const categoryIdx = new Uint8Array(count);
  const ax = new Float64Array(count);
  const ay = new Float64Array(count);
  const az = new Float64Array(count);
  const bax = new Float64Array(count);
  const bay = new Float64Array(count);
  const baz = new Float64Array(count);
  const invBaDotBa = new Float64Array(count);
  const radius = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const s = structures[i]!;
    categoryIdx[i] = CATEGORY_TO_INDEX[s.category];
    radius[i] = s.radiusMm;
    if (s.shape === "sphere") {
      isSphere[i] = 1;
      ax[i] = s.center[0];
      ay[i] = s.center[1];
      az[i] = s.center[2];
    } else {
      isSphere[i] = 0;
      ax[i] = s.a[0];
      ay[i] = s.a[1];
      az[i] = s.a[2];
      const dx = s.b[0] - s.a[0];
      const dy = s.b[1] - s.a[1];
      const dz = s.b[2] - s.a[2];
      bax[i] = dx;
      bay[i] = dy;
      baz[i] = dz;
      const dot = dx * dx + dy * dy + dz * dz;
      invBaDotBa[i] = dot > 1e-12 ? 1.0 / dot : 0.0;
    }
  }

  return {
    count,
    isSphere,
    categoryIdx,
    ax,
    ay,
    az,
    bax,
    bay,
    baz,
    invBaDotBa,
    radius,
  };
}

const packedCache = new WeakMap<SyntheticPhantom, PackedStructures>();

function getPackedStructures(phantom: SyntheticPhantom): PackedStructures {
  let packed = packedCache.get(phantom);
  if (!packed) {
    packed = packStructures(phantom.structures);
    packedCache.set(phantom, packed);
  }
  return packed;
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

/**
 * Run a deterministic seeded Monte Carlo stochastic perturbation batch for a candidate
 * neuro-corridor against a synthetic phantom's analytical SDFs.
 *
 * Physical perturbation model per sample:
 *  1. Entry registration error: isotropic 3D Gaussian offset N(0, sigmaEntryMm) on skull entry.
 *  2. Insertion axis angular error: 2D orthogonal angular deflection N(0, sigmaAngleDeg)
 *     applied along the nominal cannula length.
 *  3. Brain shift drift: magnitude N(brainShiftMeanMm, 0.3 * brainShiftMeanMm) clamped >= 0
 *     along unit(brainShiftVector), ramping linearly from 0 at skull entry (t=0) to full
 *     displacement at target depth (t=1). Each perturbed ray is therefore an exact straight
 *     segment (E_i -> T_i) matching the rendered Three.js LineSegments cloud.
 */
export function runMonteCarloBatch(
  request: CorridorRequest,
  phantomOverride?: SyntheticPhantom,
): MonteCarloResult {
  const startTime = nowMs();

  const phantom = phantomOverride ?? getPhantomById(request.phantomId);
  const packed = getPackedStructures(phantom);
  const sCount = packed.count;

  const numSamples = Math.max(1, Math.floor(request.numSamples));
  const maxVisualRays = Math.max(0, Math.floor(request.maxVisualRays ?? 400));

  const e0x = request.entryPoint[0];
  const e0y = request.entryPoint[1];
  const e0z = request.entryPoint[2];

  const t0x = request.targetPoint[0];
  const t0y = request.targetPoint[1];
  const t0z = request.targetPoint[2];

  const d0x = t0x - e0x;
  const d0y = t0y - e0y;
  const d0z = t0z - e0z;
  const pathLengthMm = Math.sqrt(d0x * d0x + d0y * d0y + d0z * d0z);
  const invLen = pathLengthMm > 1e-9 ? 1.0 / pathLengthMm : 0.0;

  // Nominal unit direction
  const dirX = d0x * invLen;
  const dirY = d0y * invLen;
  const dirZ = d0z * invLen;

  // Build orthonormal basis (u, v, dir) perpendicular to nominal trajectory
  let refX = 0;
  let refY = 1;
  let refZ = 0;
  if (Math.abs(dirY) > 0.92) {
    refX = 1;
    refY = 0;
    refZ = 0;
  }

  // u = normalize(cross(dir, ref))
  let ux = dirY * refZ - dirZ * refY;
  let uy = dirZ * refX - dirX * refZ;
  let uz = dirX * refY - dirY * refX;
  const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (uLen > 1e-9) {
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
  }

  // v = cross(dir, u)
  const vx = dirY * uz - dirZ * uy;
  const vy = dirZ * ux - dirX * uz;
  const vz = dirX * uy - dirY * ux;

  // Normalize brain shift direction
  let gx = request.brainShiftVector[0];
  let gy = request.brainShiftVector[1];
  let gz = request.brainShiftVector[2];
  const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz);
  if (gLen > 1e-9) {
    gx /= gLen;
    gy /= gLen;
    gz /= gLen;
  } else {
    gx = 0;
    gy = -1;
    gz = 0;
  }

  const sigmaEntry = Math.max(0, request.sigmaEntryMm);
  const sigmaAngleRad = Math.max(0, request.sigmaAngleDeg) * DEG_TO_RAD;
  const shiftMean = Math.max(0, request.brainShiftMeanMm);
  const shiftStd = shiftMean * BRAIN_SHIFT_CV;
  const threshold = request.cannulaRadiusMm + request.safetyMarginMm;

  // Deterministic straight-line baseline evaluation
  const detEval = evaluateDeterministicCorridor(
    phantom,
    request.entryPoint,
    request.targetPoint,
    request.cannulaRadiusMm,
    request.safetyMarginMm,
    SAMPLE_POINTS_ALONG_RAY,
  );

  // Typed arrays for zero-allocation hot loop
  const isSphere = packed.isSphere;
  const categoryIdx = packed.categoryIdx;
  const sax = packed.ax;
  const say = packed.ay;
  const saz = packed.az;
  const sbax = packed.bax;
  const sbay = packed.bay;
  const sbaz = packed.baz;
  const sinvBaDotBa = packed.invBaDotBa;
  const sradius = packed.radius;

  const sampleMinClearances = new Float32Array(numSamples);
  const structHitCounts = new Uint32Array(sCount);
  const structHitFlag = new Uint8Array(sCount);
  const catHitCounts = new Uint32Array(4);

  const safeBuf = new Float32Array(maxVisualRays * 6);
  const collidingBuf = new Float32Array(maxVisualRays * 6);
  let safeBuffered = 0;
  let collidingBuffered = 0;

  let collisionCount = 0;
  let factorShiftScore = 0;
  let factorEntryScore = 0;
  let factorAngleScore = 0;

  const rng = new SeededRng(request.seed);

  // Inline Box-Muller / Mulberry32 state or method calls (V8 inlines SeededRng methods cleanly)
  for (let sample = 0; sample < numSamples; sample++) {
    // 1. Entry registration perturbation
    const deX = sigmaEntry > 0 ? rng.nextGaussian() * sigmaEntry : 0;
    const deY = sigmaEntry > 0 ? rng.nextGaussian() * sigmaEntry : 0;
    const deZ = sigmaEntry > 0 ? rng.nextGaussian() * sigmaEntry : 0;

    const ex = e0x + deX;
    const ey = e0y + deY;
    const ez = e0z + deZ;

    // 2. Angular insertion error
    let dix = dirX;
    let diy = dirY;
    let diz = dirZ;
    if (sigmaAngleRad > 0) {
      const au = rng.nextGaussian() * sigmaAngleRad;
      const av = rng.nextGaussian() * sigmaAngleRad;
      const rx = dirX + au * ux + av * vx;
      const ry = dirY + au * uy + av * vy;
      const rz = dirZ + au * uz + av * vz;
      const rInv = 1.0 / Math.sqrt(rx * rx + ry * ry + rz * rz);
      dix = rx * rInv;
      diy = ry * rInv;
      diz = rz * rInv;
    }

    const angTipDx = (dix - dirX) * pathLengthMm;
    const angTipDy = (diy - dirY) * pathLengthMm;
    const angTipDz = (diz - dirZ) * pathLengthMm;

    // 3. Brain shift magnitude
    let shiftMag = 0;
    if (shiftMean > 0) {
      shiftMag = shiftMean + rng.nextGaussian() * shiftStd;
      if (shiftMag < 0) shiftMag = 0;
    }
    const shiftDx = gx * shiftMag;
    const shiftDy = gy * shiftMag;
    const shiftDz = gz * shiftMag;

    // Perturbed tip endpoint
    const tx = ex + dix * pathLengthMm + shiftDx;
    const ty = ey + diy * pathLengthMm + shiftDy;
    const tz = ez + diz * pathLengthMm + shiftDz;

    const segDx = tx - ex;
    const segDy = ty - ey;
    const segDz = tz - ez;

    let minClearance = 1e9;
    let worstT = 0;
    let hitAny = false;
    let hitCatMask = 0;

    for (let s = 0; s < sCount; s++) {
      structHitFlag[s] = 0;
    }

    // Evaluate 25 points along the perturbed segment [E_i -> T_i]
    for (let step = 0; step < SAMPLE_POINTS_ALONG_RAY; step++) {
      const t = step * INV_STEPS;
      const px = ex + segDx * t;
      const py = ey + segDy * t;
      const pz = ez + segDz * t;

      for (let s = 0; s < sCount; s++) {
        let rawDist: number;
        if (isSphere[s] === 1) {
          const dx = px - sax[s]!;
          const dy = py - say[s]!;
          const dz = pz - saz[s]!;
          rawDist = Math.sqrt(dx * dx + dy * dy + dz * dz) - sradius[s]!;
        } else {
          const pax = px - sax[s]!;
          const pay = py - say[s]!;
          const paz = pz - saz[s]!;
          const bx = sbax[s]!;
          const by = sbay[s]!;
          const bz = sbaz[s]!;
          let h = (pax * bx + pay * by + paz * bz) * sinvBaDotBa[s]!;
          if (h < 0) h = 0;
          else if (h > 1) h = 1;
          const dx = pax - bx * h;
          const dy = pay - by * h;
          const dz = paz - bz * h;
          rawDist = Math.sqrt(dx * dx + dy * dy + dz * dz) - sradius[s]!;
        }

        const clearance = rawDist - threshold;
        if (clearance < minClearance) {
          minClearance = clearance;
          worstT = t;
        }
        if (clearance <= 0) {
          hitAny = true;
          if (structHitFlag[s] === 0) {
            structHitFlag[s] = 1;
            structHitCounts[s]!++;
            hitCatMask |= 1 << categoryIdx[s]!;
          }
        }
      }
    }

    sampleMinClearances[sample] = minClearance;

    if (hitAny) {
      collisionCount++;
      if ((hitCatMask & 1) !== 0) catHitCounts[0]!++;
      if ((hitCatMask & 2) !== 0) catHitCounts[1]!++;
      if ((hitCatMask & 4) !== 0) catHitCounts[2]!++;
      if ((hitCatMask & 8) !== 0) catHitCounts[3]!++;

      // Decompose total perturbation vector at worstT into exact orthogonal-sum projections
      const aDx = angTipDx * worstT;
      const aDy = angTipDy * worstT;
      const aDz = angTipDz * worstT;

      const sDx = shiftDx * worstT;
      const sDy = shiftDy * worstT;
      const sDz = shiftDz * worstT;

      const totDx = deX + aDx + sDx;
      const totDy = deY + aDy + sDy;
      const totDz = deZ + aDz + sDz;

      const projEntry = deX * totDx + deY * totDy + deZ * totDz;
      const projAngle = aDx * totDx + aDy * totDy + aDz * totDz;
      const projShift = sDx * totDx + sDy * totDy + sDz * totDz;

      if (projEntry > 0) factorEntryScore += projEntry;
      if (projAngle > 0) factorAngleScore += projAngle;
      if (projShift > 0) factorShiftScore += projShift;

      if (collidingBuffered < maxVisualRays) {
        const off = collidingBuffered * 6;
        collidingBuf[off] = ex;
        collidingBuf[off + 1] = ey;
        collidingBuf[off + 2] = ez;
        collidingBuf[off + 3] = tx;
        collidingBuf[off + 4] = ty;
        collidingBuf[off + 5] = tz;
        collidingBuffered++;
      }
    } else if (safeBuffered < maxVisualRays) {
      const off = safeBuffered * 6;
      safeBuf[off] = ex;
      safeBuf[off + 1] = ey;
      safeBuf[off + 2] = ez;
      safeBuf[off + 3] = tx;
      safeBuf[off + 4] = ty;
      safeBuf[off + 5] = tz;
      safeBuffered++;
    }
  }

  // Sort per-sample minimum clearances ascending to compute 5th percentile (95% worst-case bound)
  sampleMinClearances.sort();
  const p95Idx = Math.min(numSamples - 1, Math.floor(0.05 * numSamples));
  const minDistanceP95Mm = sampleMinClearances[p95Idx] ?? 0;

  const collisionProbTotal = collisionCount / numSamples;

  const collisionProbByStructure: Record<string, number> = {};
  for (let s = 0; s < sCount; s++) {
    collisionProbByStructure[phantom.structures[s]!.id] =
      structHitCounts[s]! / numSamples;
  }

  const collisionProbByCategory: Record<StructureCategory, number> = {
    vessel: catHitCounts[0]! / numSamples,
    tract: catHitCounts[1]! / numSamples,
    ventricle: catHitCounts[2]! / numSamples,
    skull_boundary: catHitCounts[3]! / numSamples,
  };

  // Compute dominant failure factor & normalized shares
  const totalFactorScore =
    factorShiftScore + factorEntryScore + factorAngleScore;
  let dominantFailureFactor: FailureFactor = "none";
  const failureFactorShares = {
    brain_shift: 0,
    entry_registration: 0,
    angular_error: 0,
  };

  if (collisionCount > 0) {
    if (totalFactorScore > 1e-9) {
      failureFactorShares.brain_shift = factorShiftScore / totalFactorScore;
      failureFactorShares.entry_registration =
        factorEntryScore / totalFactorScore;
      failureFactorShares.angular_error = factorAngleScore / totalFactorScore;

      if (
        factorShiftScore >= factorEntryScore &&
        factorShiftScore >= factorAngleScore
      ) {
        dominantFailureFactor = "brain_shift";
      } else if (
        factorEntryScore >= factorShiftScore &&
        factorEntryScore >= factorAngleScore
      ) {
        dominantFailureFactor = "entry_registration";
      } else {
        dominantFailureFactor = "angular_error";
      }
    } else if (detEval.collision) {
      dominantFailureFactor = "nominal_geometry";
    }
  }

  // Proportionally pack up to maxVisualRays total rays into compact Float32Arrays
  const totalRaysTarget = Math.min(maxVisualRays, numSamples);
  let targetCollidingRays = Math.round(collisionProbTotal * totalRaysTarget);
  if (collisionCount > 0 && targetCollidingRays === 0 && totalRaysTarget > 0) {
    targetCollidingRays = 1;
  }
  if (
    collisionCount < numSamples &&
    targetCollidingRays === totalRaysTarget &&
    totalRaysTarget > 1
  ) {
    targetCollidingRays = totalRaysTarget - 1;
  }
  const finalCollidingRays = Math.min(collidingBuffered, targetCollidingRays);
  const finalSafeRays = Math.min(
    safeBuffered,
    Math.max(0, totalRaysTarget - finalCollidingRays),
  );

  const safeLinePositions = safeBuf.slice(0, finalSafeRays * 6);
  const collidingLinePositions = collidingBuf.slice(0, finalCollidingRays * 6);

  const spherical = entryPointToSpherical(
    request.entryPoint,
    phantom.skullBoundary.center,
  );

  const elapsedMs = nowMs() - startTime;

  return {
    phantomId: phantom.id,
    entryPoint: [e0x, e0y, e0z],
    entrySpherical: {
      thetaDeg: spherical.thetaDeg,
      phiDeg: spherical.phiDeg,
    },
    targetPoint: [t0x, t0y, t0z],
    numSamples,
    seed: request.seed,
    collisionCount,
    collisionProbTotal,
    collisionProbByStructure,
    collisionProbByCategory,
    minDistanceP95Mm,
    pathLengthMm,
    dominantFailureFactor,
    failureFactorShares,
    elapsedMs,
    deterministicCollision: detEval.collision,
    deterministicMinClearanceMm: detEval.minClearanceMm,
    safeRayCount: finalSafeRays,
    collidingRayCount: finalCollidingRays,
    safeLinePositions,
    collidingLinePositions,
  };
}
