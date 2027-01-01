import {
  MNI152_ANALYTICAL_CHAINS,
  type MniAnalyticalChain,
} from "./generated/mni152-chains";
import { SeededRng } from "./monte-carlo";
import type { Vec3 } from "./types";

const DEG_TO_RAD = Math.PI / 180;
const SAMPLE_POINTS_ALONG_RAY = 25;
const INV_STEPS = 1 / (SAMPLE_POINTS_ALONG_RAY - 1);
const BRAIN_SHIFT_CV = 0.3;
const SKULL_MIN_T = 0.12;
const SFG2_HEADER_BYTES = 40;
const SFG2_VERSION = 1;
const OOB_AVOIDANCE_MM = 100.0;
const OOB_VAULT_MM = -100.0;

/** Ghost Physics layer bitmask flags for hybrid MNI152 collision evaluation. */
export const MNI_LAYER_VESSELS = 1 << 0; // 0x01
export const MNI_LAYER_TRACTS = 1 << 1; // 0x02
export const MNI_LAYER_VENTRICLES = 1 << 2; // 0x04
export const MNI_LAYER_DEEP_CRITICAL = 1 << 3; // 0x08
export const MNI_LAYER_SKULL_VAULT = 1 << 4; // 0x10
export const MNI_LAYER_ALL = 0x1f;

export interface MniSdfGrid {
  readonly version: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly spacingMm: number;
  readonly invSpacing: number;
  readonly scaleMmPerUnit: number;
  /** Contiguous 3-channel Int16 payload (`3 * nx * ny * nz`) for zero-copy WASM upload. */
  readonly rawInt16: Int16Array;
  /** Channel 0: ventricles Euclidean SDF (positive outside, negative inside). */
  readonly ventricles: Int16Array;
  /** Channel 1: brainstem + thalamus + basal ganglia Euclidean SDF (positive outside, negative inside). */
  readonly deepCritical: Int16Array;
  /** Channel 2: inner cranial vault margin (positive safely inside skull, negative outside/bone). */
  readonly skullVaultMargin: Int16Array;
}

/**
 * Structure-of-Arrays (SoA) flattened representation of MNI152 vascular & white-matter
 * analytical capsule chains for zero-allocation hot-loop evaluation.
 */
export interface PackedMniChains {
  readonly count: number;
  readonly ax: Float64Array;
  readonly ay: Float64Array;
  readonly az: Float64Array;
  readonly bax: Float64Array;
  readonly bay: Float64Array;
  readonly baz: Float64Array;
  readonly invBaDotBa: Float64Array;
  readonly radiusMm: Float64Array;
  /** 0 = vessel, 1 = tract */
  readonly categoryCode: Uint8Array;
}

export interface InterleavedMniChains {
  readonly count: number;
  /** 8 f64s per segment: `[ax, ay, az, bax, bay, baz, invBaDotBa, radiusMm]` */
  readonly capGeom: Float64Array;
  /** 0 = vessel, 1 = tract */
  readonly capCat: Uint8Array;
}

export interface HybridMniParams {
  readonly entry: Readonly<Vec3>;
  readonly target: Readonly<Vec3>;
  readonly numSamples: number;
  readonly sigmaEntryMm: number;
  readonly sigmaAngleDeg: number;
  readonly brainShiftMeanMm: number;
  readonly brainShiftVector?: Readonly<Vec3>;
  readonly cannulaRadiusMm: number;
  readonly safetyMarginMm: number;
  readonly seed: number;
  /** Ghost Physics layer bitmask (default `0x1F` = all 5 layers active). */
  readonly activeMask?: number;
  /** Optional custom/deformed packed analytical chains (defaults to `MNI152_ANALYTICAL_CHAINS`). */
  readonly chains?: PackedMniChains;
}

export interface HybridMniDeterministicResult {
  readonly collision: boolean;
  readonly minClearanceMm: number;
  readonly pathLengthMm: number;
}

export interface HybridMniSummary {
  readonly collisionCount: number;
  readonly collisionProbTotal: number;
  readonly vesselProb: number;
  readonly tractProb: number;
  readonly ventricleProb: number;
  readonly deepCriticalProb: number;
  readonly skullProb: number;
  readonly minDistanceP95Mm: number;
  readonly detCollision: boolean;
  readonly detMinClearanceMm: number;
  readonly pathLengthMm: number;
  readonly elapsedMs: number;
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

/**
 * Parse a binary `SFG2` 3D signed distance grid (`mni152_sdf_grid.bin`).
 *
 * Binary layout (little-endian):
 *   - 40-byte header: magic `"SFG2"`, version u32=1, (nx, ny, nz) u32x3,
 *     (originX, originY, originZ) f32x3, spacingMm f32, scaleMmPerUnit f32
 *   - 3 contiguous Int16 channels in row-major `((ix * ny + iy) * nz + iz)` order:
 *     ventricles, deepCritical (brainstem + deep nuclei), skullVaultMargin.
 */
export function parseMniSdfGrid(buffer: ArrayBuffer | Uint8Array): MniSdfGrid {
  const bytes =
    buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer);

  if (bytes.byteLength < SFG2_HEADER_BYTES) {
    throw new Error(
      `Invalid SFG2 SDF grid: expected at least ${SFG2_HEADER_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const m0 = dv.getUint8(0);
  const m1 = dv.getUint8(1);
  const m2 = dv.getUint8(2);
  const m3 = dv.getUint8(3);
  if (m0 !== 0x53 || m1 !== 0x46 || m2 !== 0x47 || m3 !== 0x32) {
    throw new Error(
      `Invalid SFG2 magic header: expected "SFG2", got ${String.fromCharCode(m0, m1, m2, m3)}`,
    );
  }

  const version = dv.getUint32(4, true);
  if (version !== SFG2_VERSION) {
    throw new Error(`Unsupported SFG2 version: expected ${SFG2_VERSION}, got ${version}`);
  }

  const nx = dv.getUint32(8, true);
  const ny = dv.getUint32(12, true);
  const nz = dv.getUint32(16, true);
  if (nx === 0 || ny === 0 || nz === 0) {
    throw new Error(`Invalid SFG2 grid dimensions: (${nx}, ${ny}, ${nz})`);
  }

  const originX = dv.getFloat32(20, true);
  const originY = dv.getFloat32(24, true);
  const originZ = dv.getFloat32(28, true);
  const spacingMm = dv.getFloat32(32, true);
  const scaleMmPerUnit = dv.getFloat32(36, true);

  if (!(spacingMm > 0) || !(scaleMmPerUnit > 0)) {
    throw new Error(
      `Invalid SFG2 spacing (${spacingMm}) or scale (${scaleMmPerUnit})`,
    );
  }

  const channelLen = nx * ny * nz;
  const totalInt16 = channelLen * 3;
  const expectedBytes = SFG2_HEADER_BYTES + totalInt16 * 2;
  if (bytes.byteLength < expectedBytes) {
    throw new Error(
      `Truncated SFG2 SDF payload: expected ${expectedBytes} bytes, got ${bytes.byteLength}`,
    );
  }

  const payloadOffset = bytes.byteOffset + SFG2_HEADER_BYTES;
  let rawInt16: Int16Array;
  if (payloadOffset % 2 === 0) {
    rawInt16 = new Int16Array(bytes.buffer, payloadOffset, totalInt16);
  } else {
    const copy = new Uint8Array(totalInt16 * 2);
    copy.set(bytes.subarray(SFG2_HEADER_BYTES, SFG2_HEADER_BYTES + totalInt16 * 2));
    rawInt16 = new Int16Array(copy.buffer, 0, totalInt16);
  }

  const ventricles = rawInt16.subarray(0, channelLen);
  const deepCritical = rawInt16.subarray(channelLen, channelLen * 2);
  const skullVaultMargin = rawInt16.subarray(channelLen * 2, channelLen * 3);

  return {
    version,
    nx,
    ny,
    nz,
    originX,
    originY,
    originZ,
    spacingMm,
    invSpacing: 1.0 / spacingMm,
    scaleMmPerUnit,
    rawInt16,
    ventricles,
    deepCritical,
    skullVaultMargin,
  };
}

/**
 * Exact clamped trilinear interpolation on an `SFG2` Int16 3D SDF channel.
 * Returns physical distance in millimeters (`Int16 * scaleMmPerUnit`), or
 * `outOfBoundsVal` if `(x, y, z)` lies outside the grid's voxel bounds.
 */
export function sampleTrilinearSdf(
  grid: MniSdfGrid,
  channel: Int16Array,
  x: number,
  y: number,
  z: number,
  outOfBoundsVal: number,
): number {
  const gx = (x - grid.originX) * grid.invSpacing;
  const gy = (y - grid.originY) * grid.invSpacing;
  const gz = (z - grid.originZ) * grid.invSpacing;

  const maxX = grid.nx - 1;
  const maxY = grid.ny - 1;
  const maxZ = grid.nz - 1;

  if (gx < 0 || gy < 0 || gz < 0 || gx > maxX || gy > maxY || gz > maxZ) {
    return outOfBoundsVal;
  }

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const z0 = Math.floor(gz);
  const x1 = x0 < maxX ? x0 + 1 : maxX;
  const y1 = y0 < maxY ? y0 + 1 : maxY;
  const z1 = z0 < maxZ ? z0 + 1 : maxZ;

  const fx = gx - x0;
  const fy = gy - y0;
  const fz = gz - z0;

  const ny = grid.ny;
  const nz = grid.nz;
  const x0Base = x0 * ny;
  const x1Base = x1 * ny;

  const row00 = (x0Base + y0) * nz;
  const row01 = (x0Base + y1) * nz;
  const row10 = (x1Base + y0) * nz;
  const row11 = (x1Base + y1) * nz;

  const v000 = channel[row00 + z0]!;
  const v001 = channel[row00 + z1]!;
  const v010 = channel[row01 + z0]!;
  const v011 = channel[row01 + z1]!;
  const v100 = channel[row10 + z0]!;
  const v101 = channel[row10 + z1]!;
  const v110 = channel[row11 + z0]!;
  const v111 = channel[row11 + z1]!;

  const c00 = v000 + (v001 - v000) * fz;
  const c01 = v010 + (v011 - v010) * fz;
  const c10 = v100 + (v101 - v100) * fz;
  const c11 = v110 + (v111 - v110) * fz;

  const c0 = c00 + (c01 - c00) * fy;
  const c1 = c10 + (c11 - c10) * fy;

  return (c0 + (c1 - c0) * fx) * grid.scaleMmPerUnit;
}

let cachedDefaultChains: PackedMniChains | null = null;

/**
 * Flatten MNI152 analytical vascular/tract chains into zero-allocation Structure-of-Arrays
 * typed arrays (`categoryCode`: 0 = vessel, 1 = tract).
 */
export function packMniAnalyticalChains(
  chains: readonly MniAnalyticalChain[] = MNI152_ANALYTICAL_CHAINS,
): PackedMniChains {
  if (chains === MNI152_ANALYTICAL_CHAINS && cachedDefaultChains !== null) {
    return cachedDefaultChains;
  }

  let count = 0;
  for (let c = 0; c < chains.length; c++) {
    count += chains[c]!.segments.length;
  }

  const ax = new Float64Array(count);
  const ay = new Float64Array(count);
  const az = new Float64Array(count);
  const bax = new Float64Array(count);
  const bay = new Float64Array(count);
  const baz = new Float64Array(count);
  const invBaDotBa = new Float64Array(count);
  const radiusMm = new Float64Array(count);
  const categoryCode = new Uint8Array(count);

  let idx = 0;
  for (let c = 0; c < chains.length; c++) {
    const chain = chains[c]!;
    const cat = chain.category === "tract" ? 1 : 0;
    const segs = chain.segments;
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s]!;
      const x0 = seg.a[0];
      const y0 = seg.a[1];
      const z0 = seg.a[2];
      const dx = seg.b[0] - x0;
      const dy = seg.b[1] - y0;
      const dz = seg.b[2] - z0;
      const dot = dx * dx + dy * dy + dz * dz;

      ax[idx] = x0;
      ay[idx] = y0;
      az[idx] = z0;
      bax[idx] = dx;
      bay[idx] = dy;
      baz[idx] = dz;
      invBaDotBa[idx] = dot > 1e-12 ? 1.0 / dot : 0.0;
      radiusMm[idx] = seg.radiusMm;
      categoryCode[idx] = cat;
      idx++;
    }
  }

  const packed: PackedMniChains = {
    count,
    ax,
    ay,
    az,
    bax,
    bay,
    baz,
    invBaDotBa,
    radiusMm,
    categoryCode,
  };

  if (chains === MNI152_ANALYTICAL_CHAINS) {
    cachedDefaultChains = packed;
  }
  return packed;
}

/**
 * Pack analytical capsule chains into the interleaved 8-float-per-segment buffer layout
 * consumed by Blood's `sim_blood_eval_mni_hybrid` WASM/native ABI.
 */
export function packMniChainsInterleaved(
  packed: PackedMniChains = packMniAnalyticalChains(),
): InterleavedMniChains {
  const count = packed.count;
  const capGeom = new Float64Array(count * 8);
  const capCat = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const off = i * 8;
    capGeom[off] = packed.ax[i]!;
    capGeom[off + 1] = packed.ay[i]!;
    capGeom[off + 2] = packed.az[i]!;
    capGeom[off + 3] = packed.bax[i]!;
    capGeom[off + 4] = packed.bay[i]!;
    capGeom[off + 5] = packed.baz[i]!;
    capGeom[off + 6] = packed.invBaDotBa[i]!;
    capGeom[off + 7] = packed.radiusMm[i]!;
    capCat[i] = packed.categoryCode[i]!;
  }
  return { count, capGeom, capCat };
}

/**
 * Evaluate the deterministic nominal straight-line corridor `(entry -> target)` along
 * 25 points against the active hybrid MNI152 layers.
 */
export function evaluateHybridMniDeterministic(
  grid: MniSdfGrid,
  entry: Readonly<Vec3>,
  target: Readonly<Vec3>,
  cannulaRadiusMm: number,
  safetyMarginMm: number,
  activeMask: number = MNI_LAYER_ALL,
  chains: PackedMniChains = packMniAnalyticalChains(),
): HybridMniDeterministicResult {
  const e0x = entry[0];
  const e0y = entry[1];
  const e0z = entry[2];
  const segDx = target[0] - e0x;
  const segDy = target[1] - e0y;
  const segDz = target[2] - e0z;
  const pathLengthMm = Math.sqrt(segDx * segDx + segDy * segDy + segDz * segDz);
  const effectiveRadius = cannulaRadiusMm + safetyMarginMm;

  const checkVessels = (activeMask & MNI_LAYER_VESSELS) !== 0;
  const checkTracts = (activeMask & MNI_LAYER_TRACTS) !== 0;
  const checkCapsules = checkVessels || checkTracts;
  const checkVentricles = (activeMask & MNI_LAYER_VENTRICLES) !== 0;
  const checkDeep = (activeMask & MNI_LAYER_DEEP_CRITICAL) !== 0;
  const checkSkull = (activeMask & MNI_LAYER_SKULL_VAULT) !== 0;

  const capCount = chains.count;
  const cax = chains.ax;
  const cay = chains.ay;
  const caz = chains.az;
  const cbax = chains.bax;
  const cbay = chains.bay;
  const cbaz = chains.baz;
  const cinv = chains.invBaDotBa;
  const crad = chains.radiusMm;
  const ccat = chains.categoryCode;

  const chVent = grid.ventricles;
  const chDeep = grid.deepCritical;
  const chVault = grid.skullVaultMargin;

  let minClearance = 1e9;

  for (let step = 0; step < SAMPLE_POINTS_ALONG_RAY; step++) {
    const t = step * INV_STEPS;
    const px = e0x + segDx * t;
    const py = e0y + segDy * t;
    const pz = e0z + segDz * t;

    if (checkVentricles) {
      const clearance =
        sampleTrilinearSdf(grid, chVent, px, py, pz, OOB_AVOIDANCE_MM) -
        effectiveRadius;
      if (clearance < minClearance) minClearance = clearance;
    }
    if (checkDeep) {
      const clearance =
        sampleTrilinearSdf(grid, chDeep, px, py, pz, OOB_AVOIDANCE_MM) -
        effectiveRadius;
      if (clearance < minClearance) minClearance = clearance;
    }
    if (checkSkull && t >= SKULL_MIN_T) {
      const clearance =
        sampleTrilinearSdf(grid, chVault, px, py, pz, OOB_VAULT_MM) -
        effectiveRadius;
      if (clearance < minClearance) minClearance = clearance;
    }

    if (checkCapsules) {
      for (let s = 0; s < capCount; s++) {
        const cat = ccat[s]!;
        if ((cat === 0 && !checkVessels) || (cat === 1 && !checkTracts)) {
          continue;
        }
        const pax = px - cax[s]!;
        const pay = py - cay[s]!;
        const paz = pz - caz[s]!;
        const bx = cbax[s]!;
        const by = cbay[s]!;
        const bz = cbaz[s]!;
        let h = (pax * bx + pay * by + paz * bz) * cinv[s]!;
        if (h < 0) h = 0;
        else if (h > 1) h = 1;
        const dx = pax - bx * h;
        const dy = pay - by * h;
        const dz = paz - bz * h;
        const clearance =
          Math.sqrt(dx * dx + dy * dy + dz * dz) - (crad[s]! + effectiveRadius);
        if (clearance < minClearance) minClearance = clearance;
      }
    }
  }

  return {
    collision: minClearance <= 0.0,
    minClearanceMm: minClearance,
    pathLengthMm,
  };
}

/**
 * Run a deterministic seeded Monte Carlo perturbation batch against the hybrid MNI152
 * 3D volumetric SDF grid (ventricles, brainstem/deep nuclei, inner cranial vault) +
 * 36 analytical vascular & white-matter tract capsule chains.
 *
 * Uses the exact same Mulberry32 PRNG + Box-Muller perturbation model as `runMonteCarloBatch`,
 * and supports Ghost Physics layer toggling via `activeMask` (bits 0..4, default `0x1F`).
 */
export function runHybridMniMonteCarlo(
  grid: MniSdfGrid,
  params: HybridMniParams,
): HybridMniSummary {
  const startTime = nowMs();

  const chains = params.chains ?? packMniAnalyticalChains();
  const activeMask = (params.activeMask ?? MNI_LAYER_ALL) >>> 0;
  const numSamples = Math.max(1, Math.floor(params.numSamples));

  const e0x = params.entry[0];
  const e0y = params.entry[1];
  const e0z = params.entry[2];
  const t0x = params.target[0];
  const t0y = params.target[1];
  const t0z = params.target[2];

  const d0x = t0x - e0x;
  const d0y = t0y - e0y;
  const d0z = t0z - e0z;
  const pathLengthMm = Math.sqrt(d0x * d0x + d0y * d0y + d0z * d0z);
  const invLen = pathLengthMm > 1e-9 ? 1.0 / pathLengthMm : 0.0;

  const dirX = d0x * invLen;
  const dirY = d0y * invLen;
  const dirZ = d0z * invLen;

  // Orthonormal basis (u, v, dir) perpendicular to nominal trajectory
  let refX = 0;
  let refY = 1;
  let refZ = 0;
  if (Math.abs(dirY) > 0.92) {
    refX = 1;
    refY = 0;
    refZ = 0;
  }

  let ux = dirY * refZ - dirZ * refY;
  let uy = dirZ * refX - dirX * refZ;
  let uz = dirX * refY - dirY * refX;
  const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (uLen > 1e-9) {
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
  }

  const vx = dirY * uz - dirZ * uy;
  const vy = dirZ * ux - dirX * uz;
  const vz = dirX * uy - dirY * ux;

  // Normalize brain shift vector
  const bsv = params.brainShiftVector;
  let gx = bsv ? bsv[0] : 0;
  let gy = bsv ? bsv[1] : -1;
  let gz = bsv ? bsv[2] : 0;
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

  const sigmaEntry = Math.max(0, params.sigmaEntryMm);
  const sigmaAngleRad = Math.max(0, params.sigmaAngleDeg) * DEG_TO_RAD;
  const shiftMean = Math.max(0, params.brainShiftMeanMm);
  const shiftStd = shiftMean * BRAIN_SHIFT_CV;
  const cannulaRadius = Math.max(0, params.cannulaRadiusMm);
  const safetyMargin = Math.max(0, params.safetyMarginMm);
  const effectiveRadius = cannulaRadius + safetyMargin;

  // Deterministic straight-line baseline evaluation
  const det = evaluateHybridMniDeterministic(
    grid,
    params.entry,
    params.target,
    cannulaRadius,
    safetyMargin,
    activeMask,
    chains,
  );

  const checkVessels = (activeMask & MNI_LAYER_VESSELS) !== 0;
  const checkTracts = (activeMask & MNI_LAYER_TRACTS) !== 0;
  const checkCapsules = checkVessels || checkTracts;
  const checkVentricles = (activeMask & MNI_LAYER_VENTRICLES) !== 0;
  const checkDeep = (activeMask & MNI_LAYER_DEEP_CRITICAL) !== 0;
  const checkSkull = (activeMask & MNI_LAYER_SKULL_VAULT) !== 0;

  // Pre-filter active capsule segments once outside the Monte Carlo hot loop
  const totalCaps = chains.count;
  const activeIndices: number[] = [];
  if (checkCapsules) {
    for (let s = 0; s < totalCaps; s++) {
      const cat = chains.categoryCode[s]!;
      if ((cat === 0 && checkVessels) || (cat === 1 && checkTracts)) {
        activeIndices.push(s);
      }
    }
  }
  const activeCapCount = activeIndices.length;
  const cax = new Float64Array(activeCapCount);
  const cay = new Float64Array(activeCapCount);
  const caz = new Float64Array(activeCapCount);
  const cbax = new Float64Array(activeCapCount);
  const cbay = new Float64Array(activeCapCount);
  const cbaz = new Float64Array(activeCapCount);
  const cinv = new Float64Array(activeCapCount);
  const ceffRad = new Float64Array(activeCapCount);
  const cmx = new Float64Array(activeCapCount);
  const cmy = new Float64Array(activeCapCount);
  const cmz = new Float64Array(activeCapCount);
  const creach = new Float64Array(activeCapCount);
  const ccatBit = new Uint8Array(activeCapCount);

  for (let i = 0; i < activeCapCount; i++) {
    const s = activeIndices[i]!;
    const ax0 = chains.ax[s]!;
    const ay0 = chains.ay[s]!;
    const az0 = chains.az[s]!;
    const bx0 = chains.bax[s]!;
    const by0 = chains.bay[s]!;
    const bz0 = chains.baz[s]!;
    const effR = chains.radiusMm[s]! + effectiveRadius;
    cax[i] = ax0;
    cay[i] = ay0;
    caz[i] = az0;
    cbax[i] = bx0;
    cbay[i] = by0;
    cbaz[i] = bz0;
    cinv[i] = chains.invBaDotBa[s]!;
    ceffRad[i] = effR;
    cmx[i] = ax0 + 0.5 * bx0;
    cmy[i] = ay0 + 0.5 * by0;
    cmz[i] = az0 + 0.5 * bz0;
    creach[i] = 0.5 * Math.sqrt(bx0 * bx0 + by0 * by0 + bz0 * bz0) + effR;
    ccatBit[i] = chains.categoryCode[s] === 1 ? MNI_LAYER_TRACTS : MNI_LAYER_VESSELS;
  }

  const chVent = grid.ventricles;
  const chDeep = grid.deepCritical;
  const chVault = grid.skullVaultMargin;
  const ox = grid.originX;
  const oy = grid.originY;
  const oz = grid.originZ;
  const invSpacing = grid.invSpacing;
  const scale = grid.scaleMmPerUnit;
  const maxX = grid.nx - 1;
  const maxY = grid.ny - 1;
  const maxZ = grid.nz - 1;
  const ny = grid.ny;
  const nz = grid.nz;

  const sampleMinClearances = new Float64Array(numSamples);

  let collisionCount = 0;
  let vesselHits = 0;
  let tractHits = 0;
  let ventricleHits = 0;
  let deepHits = 0;
  let skullHits = 0;

  const rng = new SeededRng(params.seed);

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

    // 3. Brain shift magnitude
    let shiftMag = 0;
    if (shiftMean > 0) {
      shiftMag = shiftMean + rng.nextGaussian() * shiftStd;
      if (shiftMag < 0) shiftMag = 0;
    }

    // Perturbed tip endpoint
    const tx = ex + dix * pathLengthMm + gx * shiftMag;
    const ty = ey + diy * pathLengthMm + gy * shiftMag;
    const tz = ez + diz * pathLengthMm + gz * shiftMag;

    const segDx = tx - ex;
    const segDy = ty - ey;
    const segDz = tz - ez;

    let minClearance = 1e9;
    let hitMask = 0;

    // 1. Evaluate 25 points along [E_i -> T_i] against active 3D SDF grid channels first
    // (tightens minClearance immediately before capsule culling!)
    if (checkVentricles || checkDeep || checkSkull) {
      for (let step = 0; step < SAMPLE_POINTS_ALONG_RAY; step++) {
        const t = step * INV_STEPS;
        const checkSkullNow = checkSkull && t >= SKULL_MIN_T;
        if (!checkVentricles && !checkDeep && !checkSkullNow) continue;

        const px = ex + segDx * t;
        const py = ey + segDy * t;
        const pz = ez + segDz * t;

        const gxv = (px - ox) * invSpacing;
        const gyv = (py - oy) * invSpacing;
        const gzv = (pz - oz) * invSpacing;

        if (
          gxv < 0 ||
          gyv < 0 ||
          gzv < 0 ||
          gxv > maxX ||
          gyv > maxY ||
          gzv > maxZ
        ) {
          if (checkVentricles) {
            const cl = OOB_AVOIDANCE_MM - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_VENTRICLES;
          }
          if (checkDeep) {
            const cl = OOB_AVOIDANCE_MM - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_DEEP_CRITICAL;
          }
          if (checkSkullNow) {
            const cl = OOB_VAULT_MM - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_SKULL_VAULT;
          }
        } else {
          const x0 = Math.floor(gxv);
          const y0 = Math.floor(gyv);
          const z0 = Math.floor(gzv);
          const x1 = x0 < maxX ? x0 + 1 : maxX;
          const y1 = y0 < maxY ? y0 + 1 : maxY;
          const z1 = z0 < maxZ ? z0 + 1 : maxZ;

          const fx = gxv - x0;
          const fy = gyv - y0;
          const fz = gzv - z0;

          const x0Base = x0 * ny;
          const x1Base = x1 * ny;
          const i000 = (x0Base + y0) * nz + z0;
          const i001 = (x0Base + y0) * nz + z1;
          const i010 = (x0Base + y1) * nz + z0;
          const i011 = (x0Base + y1) * nz + z1;
          const i100 = (x1Base + y0) * nz + z0;
          const i101 = (x1Base + y0) * nz + z1;
          const i110 = (x1Base + y1) * nz + z0;
          const i111 = (x1Base + y1) * nz + z1;

          if (checkVentricles) {
            const c00 = chVent[i000]! + (chVent[i001]! - chVent[i000]!) * fz;
            const c01 = chVent[i010]! + (chVent[i011]! - chVent[i010]!) * fz;
            const c10 = chVent[i100]! + (chVent[i101]! - chVent[i100]!) * fz;
            const c11 = chVent[i110]! + (chVent[i111]! - chVent[i110]!) * fz;
            const c0 = c00 + (c01 - c00) * fy;
            const c1 = c10 + (c11 - c10) * fy;
            const cl = (c0 + (c1 - c0) * fx) * scale - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_VENTRICLES;
          }

          if (checkDeep) {
            const c00 = chDeep[i000]! + (chDeep[i001]! - chDeep[i000]!) * fz;
            const c01 = chDeep[i010]! + (chDeep[i011]! - chDeep[i010]!) * fz;
            const c10 = chDeep[i100]! + (chDeep[i101]! - chDeep[i100]!) * fz;
            const c11 = chDeep[i110]! + (chDeep[i111]! - chDeep[i110]!) * fz;
            const c0 = c00 + (c01 - c00) * fy;
            const c1 = c10 + (c11 - c10) * fy;
            const cl = (c0 + (c1 - c0) * fx) * scale - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_DEEP_CRITICAL;
          }

          if (checkSkullNow) {
            const c00 = chVault[i000]! + (chVault[i001]! - chVault[i000]!) * fz;
            const c01 = chVault[i010]! + (chVault[i011]! - chVault[i010]!) * fz;
            const c10 = chVault[i100]! + (chVault[i101]! - chVault[i100]!) * fz;
            const c11 = chVault[i110]! + (chVault[i111]! - chVault[i110]!) * fz;
            const c0 = c00 + (c01 - c00) * fy;
            const c1 = c10 + (c11 - c10) * fy;
            const cl = (c0 + (c1 - c0) * fx) * scale - effectiveRadius;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= MNI_LAYER_SKULL_VAULT;
          }
        }
      }
    }

    // 2. Evaluate active analytical capsules with exact lossless triangle-inequality ray culling
    if (activeCapCount > 0) {
      const rayMx = ex + 0.5 * segDx;
      const rayMy = ey + 0.5 * segDy;
      const rayMz = ez + 0.5 * segDz;
      const rayHalfLen =
        0.5 * Math.sqrt(segDx * segDx + segDy * segDy + segDz * segDz);

      for (let s = 0; s < activeCapCount; s++) {
        const catBit = ccatBit[s]!;
        const bound =
          (hitMask & catBit) === 0 && minClearance < 0 ? 0 : minClearance;
        const maxCenterDist = rayHalfLen + creach[s]! + bound + 1e-6;
        if (maxCenterDist < 0) continue;

        const mdx = rayMx - cmx[s]!;
        const mdy = rayMy - cmy[s]!;
        const mdz = rayMz - cmz[s]!;
        if (mdx * mdx + mdy * mdy + mdz * mdz > maxCenterDist * maxCenterDist) {
          continue;
        }

        const ax0 = cax[s]!;
        const ay0 = cay[s]!;
        const az0 = caz[s]!;
        const bx = cbax[s]!;
        const by = cbay[s]!;
        const bz = cbaz[s]!;
        const invDot = cinv[s]!;
        const effRad = ceffRad[s]!;

        for (let step = 0; step < SAMPLE_POINTS_ALONG_RAY; step++) {
          const t = step * INV_STEPS;
          const pax = ex + segDx * t - ax0;
          const pay = ey + segDy * t - ay0;
          const paz = ez + segDz * t - az0;
          let h = (pax * bx + pay * by + paz * bz) * invDot;
          if (h < 0) h = 0;
          else if (h > 1) h = 1;
          const dx = pax - bx * h;
          const dy = pay - by * h;
          const dz = paz - bz * h;
          const d2 = dx * dx + dy * dy + dz * dz;

          const curBound =
            (hitMask & catBit) === 0 && minClearance < 0 ? 0 : minClearance;
          const maxDist = curBound + effRad + 1e-9;
          if (maxDist >= 0 && d2 <= maxDist * maxDist) {
            const cl = Math.sqrt(d2) - effRad;
            if (cl < minClearance) minClearance = cl;
            if (cl <= 0) hitMask |= catBit;
          }
        }
      }
    }

    sampleMinClearances[sample] = minClearance;

    if (hitMask !== 0) {
      collisionCount++;
      if ((hitMask & MNI_LAYER_VESSELS) !== 0) vesselHits++;
      if ((hitMask & MNI_LAYER_TRACTS) !== 0) tractHits++;
      if ((hitMask & MNI_LAYER_VENTRICLES) !== 0) ventricleHits++;
      if ((hitMask & MNI_LAYER_DEEP_CRITICAL) !== 0) deepHits++;
      if ((hitMask & MNI_LAYER_SKULL_VAULT) !== 0) skullHits++;
    }
  }

  sampleMinClearances.sort();
  const p95Idx = Math.min(numSamples - 1, Math.floor(0.05 * numSamples));
  const minDistanceP95Mm = sampleMinClearances[p95Idx] ?? 0;

  const elapsedMs = nowMs() - startTime;

  return {
    collisionCount,
    collisionProbTotal: collisionCount / numSamples,
    vesselProb: vesselHits / numSamples,
    tractProb: tractHits / numSamples,
    ventricleProb: ventricleHits / numSamples,
    deepCriticalProb: deepHits / numSamples,
    skullProb: skullHits / numSamples,
    minDistanceP95Mm,
    detCollision: det.collision,
    detMinClearanceMm: det.minClearanceMm,
    pathLengthMm,
    elapsedMs,
  };
}
