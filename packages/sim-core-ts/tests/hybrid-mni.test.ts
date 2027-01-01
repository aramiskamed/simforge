import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MNI152_ANALYTICAL_CHAINS,
  MNI_LAYER_ALL,
  MNI_LAYER_DEEP_CRITICAL,
  MNI_LAYER_SKULL_VAULT,
  MNI_LAYER_TRACTS,
  MNI_LAYER_VENTRICLES,
  MNI_LAYER_VESSELS,
  packMniAnalyticalChains,
  packMniChainsInterleaved,
  parseMniSdfGrid,
  runHybridMniMonteCarlo,
  sampleTrilinearSdf,
  type MniSdfGrid,
} from "../src/index";

const SDF_GRID_PATH = resolve(
  __dirname,
  "../../../apps/web/public/anatomy/mni152_sdf_grid.bin",
);

const RISKY_TRANS_SYLVIAN = {
  entry: [64, 8, -2] as const,
  target: [38, 12, 10] as const,
};

const SAFE_SUPERIOR_FRONTAL = {
  entry: [24, 58, 28] as const,
  target: [32, 24, 22] as const,
};

function loadRealMniGrid(): MniSdfGrid {
  const buf = readFileSync(SDF_GRID_PATH);
  return parseMniSdfGrid(buf);
}

describe("SFG2 MNI152 3D SDF Grid parser & trilinear interpolation", () => {
  it("parses real mni152_sdf_grid.bin with exact header metadata and 3 channels", () => {
    const grid = loadRealMniGrid();
    expect(grid.version).toBe(1);
    expect([grid.nx, grid.ny, grid.nz]).toEqual([67, 65, 77]);
    expect([grid.originX, grid.originY, grid.originZ]).toEqual([-82.5, -70, -112.5]);
    expect(grid.spacingMm).toBe(2.5);
    expect(grid.scaleMmPerUnit).toBeCloseTo(0.01, 6);

    const expectedChannelLen = 67 * 65 * 77;
    expect(grid.ventricles.length).toBe(expectedChannelLen);
    expect(grid.deepCritical.length).toBe(expectedChannelLen);
    expect(grid.skullVaultMargin.length).toBe(expectedChannelLen);
    expect(grid.rawInt16.length).toBe(expectedChannelLen * 3);
  });

  it("handles unaligned Uint8Array views cleanly without RangeError", () => {
    const raw = readFileSync(SDF_GRID_PATH);
    const padded = new Uint8Array(raw.byteLength + 1);
    padded.set(raw, 1);
    const unaligned = padded.subarray(1);
    expect(unaligned.byteOffset % 2).toBe(1);

    const grid = parseMniSdfGrid(unaligned);
    expect(grid.nx).toBe(67);
    expect(grid.ventricles[0]).toBe(loadRealMniGrid().ventricles[0]);
  });

  it("rejects malformed magic bytes, unsupported versions, and truncated payloads", () => {
    const badMagic = new Uint8Array(64);
    expect(() => parseMniSdfGrid(badMagic)).toThrow(/magic/i);

    const badVersion = new Uint8Array(64);
    badVersion.set([0x53, 0x46, 0x47, 0x32], 0);
    new DataView(badVersion.buffer).setUint32(4, 2, true);
    expect(() => parseMniSdfGrid(badVersion)).toThrow(/version/i);

    const truncated = new Uint8Array(40);
    truncated.set([0x53, 0x46, 0x47, 0x32], 0);
    const dv = new DataView(truncated.buffer);
    dv.setUint32(4, 1, true);
    dv.setUint32(8, 2, true);
    dv.setUint32(12, 2, true);
    dv.setUint32(16, 2, true);
    dv.setFloat32(32, 2.5, true);
    dv.setFloat32(36, 0.01, true);
    expect(() => parseMniSdfGrid(truncated)).toThrow(/truncated/i);
  });

  it("computes exact trilinear interpolation on a synthetic linear SDF and handles OOB", () => {
    // 3x3x3 grid: origin (0,0,0), spacing 2mm, scale 0.01mm
    // Channel 0 encodes f(x, y, z) = x + 2*y + 3*z (mm)
    const buf = new ArrayBuffer(40 + 3 * 27 * 2);
    const dv = new DataView(buf);
    dv.setUint8(0, 0x53);
    dv.setUint8(1, 0x46);
    dv.setUint8(2, 0x47);
    dv.setUint8(3, 0x32);
    dv.setUint32(4, 1, true);
    dv.setUint32(8, 3, true);
    dv.setUint32(12, 3, true);
    dv.setUint32(16, 3, true);
    dv.setFloat32(20, 0, true);
    dv.setFloat32(24, 0, true);
    dv.setFloat32(28, 0, true);
    dv.setFloat32(32, 2.0, true);
    dv.setFloat32(36, 0.01, true);

    const ch = new Int16Array(buf, 40, 27 * 3);
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        for (let iz = 0; iz < 3; iz++) {
          const idx = (ix * 3 + iy) * 3 + iz;
          ch[idx] = Math.round((ix * 2 + 2 * (iy * 2) + 3 * (iz * 2)) * 100);
        }
      }
    }

    const grid = parseMniSdfGrid(buf);
    expect(sampleTrilinearSdf(grid, grid.ventricles, 1.5, 2.5, 3.5, 100)).toBeCloseTo(
      17.0,
      5,
    );
    expect(sampleTrilinearSdf(grid, grid.ventricles, 4.0, 4.0, 4.0, 100)).toBeCloseTo(
      24.0,
      5,
    );
    expect(sampleTrilinearSdf(grid, grid.ventricles, -0.1, 1.0, 1.0, 100)).toBe(100);
    expect(sampleTrilinearSdf(grid, grid.ventricles, 4.1, 1.0, 1.0, -100)).toBe(-100);
  });

  it("samples anatomically sensible real MNI152 landmarks (brainstem, lateral ventricle, cortex)", () => {
    const grid = loadRealMniGrid();
    // Center of pons/brainstem in Sim3D [x=0, y=-24 (MNI Z), z=-24 (MNI Y)] should be inside deepCritical (< 0)
    expect(sampleTrilinearSdf(grid, grid.deepCritical, 0, -24, -24, 100)).toBeLessThan(0);
    // Inside right anterior superior frontal white matter [24, 34, 24]: safely inside vault (> 0) and outside deepCritical (> 0)
    expect(sampleTrilinearSdf(grid, grid.skullVaultMargin, 24, 34, 24, -100)).toBeGreaterThan(5);
    expect(sampleTrilinearSdf(grid, grid.deepCritical, 24, 34, 24, 100)).toBeGreaterThan(5);
    // Far outside skull [80, 80, 70]: outside cranial vault (< 0)
    expect(sampleTrilinearSdf(grid, grid.skullVaultMargin, 80, 80, 70, -100)).toBeLessThan(0);
  });
});

describe("MNI152 Analytical Chain Packing & Hybrid Monte Carlo Engine", () => {
  it("packs all 36 MNI152 analytical chains into SoA and interleaved buffers consistently", () => {
    expect(MNI152_ANALYTICAL_CHAINS.length).toBe(36);
    const packed = packMniAnalyticalChains();
    expect(packed.count).toBe(226);

    let vessels = 0;
    let tracts = 0;
    for (let i = 0; i < packed.count; i++) {
      if (packed.categoryCode[i] === 0) vessels++;
      else if (packed.categoryCode[i] === 1) tracts++;
      expect(packed.radiusMm[i]).toBeGreaterThan(0);
      expect(packed.invBaDotBa[i]).toBeGreaterThan(0);
    }
    expect(vessels).toBe(184);
    expect(tracts).toBe(42);

    const interleaved = packMniChainsInterleaved(packed);
    expect(interleaved.count).toBe(226);
    expect(interleaved.capGeom.length).toBe(226 * 8);
    expect(interleaved.capCat.length).toBe(226);
  });

  it("distinguishes risky trans-Sylvian corridor (det safe, ~59% stochastic) from safe superior frontal corridor (< 1%)", () => {
    const grid = loadRealMniGrid();

    const risky = runHybridMniMonteCarlo(grid, {
      ...RISKY_TRANS_SYLVIAN,
      numSamples: 10000,
      sigmaEntryMm: 1.5,
      sigmaAngleDeg: 1.0,
      brainShiftMeanMm: 5.0,
      brainShiftVector: [0, -1, 0],
      cannulaRadiusMm: 1.5,
      safetyMarginMm: 1.0,
      seed: 42,
      activeMask: MNI_LAYER_ALL,
    });

    expect(risky.detCollision).toBe(false);
    expect(risky.detMinClearanceMm).toBeGreaterThan(0.5);
    expect(risky.collisionProbTotal).toBeGreaterThan(0.4);
    expect(risky.vesselProb).toBeGreaterThan(0.4);
    expect(risky.minDistanceP95Mm).toBeLessThan(0);

    const safe = runHybridMniMonteCarlo(grid, {
      ...SAFE_SUPERIOR_FRONTAL,
      numSamples: 10000,
      sigmaEntryMm: 1.5,
      sigmaAngleDeg: 1.0,
      brainShiftMeanMm: 5.0,
      brainShiftVector: [0, -1, 0],
      cannulaRadiusMm: 1.5,
      safetyMarginMm: 1.0,
      seed: 42,
      activeMask: MNI_LAYER_ALL,
    });

    expect(safe.detCollision).toBe(false);
    expect(safe.detMinClearanceMm).toBeGreaterThan(4.0);
    expect(safe.collisionProbTotal).toBeLessThan(0.01);
    expect(safe.minDistanceP95Mm).toBeGreaterThan(2.0);
  });

  it("is bit-identical across repeated runs with the same seed and obeys Ghost Physics layer bitmasks", () => {
    const grid = loadRealMniGrid();
    const baseParams = {
      ...RISKY_TRANS_SYLVIAN,
      numSamples: 2000,
      sigmaEntryMm: 1.5,
      sigmaAngleDeg: 1.0,
      brainShiftMeanMm: 5.0,
      brainShiftVector: [0, -1, 0] as const,
      cannulaRadiusMm: 1.5,
      safetyMarginMm: 1.0,
      seed: 2027,
    };

    const runA = runHybridMniMonteCarlo(grid, { ...baseParams, activeMask: MNI_LAYER_ALL });
    const runB = runHybridMniMonteCarlo(grid, { ...baseParams, activeMask: MNI_LAYER_ALL });
    expect(runA.collisionCount).toBe(runB.collisionCount);
    expect(runA.minDistanceP95Mm).toBe(runB.minDistanceP95Mm);
    expect(runA.detMinClearanceMm).toBe(runB.detMinClearanceMm);

    // Disable vessels via Ghost Physics bitmask -> vesselProb drops to 0 and total collision drops dramatically
    const noVessels = runHybridMniMonteCarlo(grid, {
      ...baseParams,
      activeMask: MNI_LAYER_ALL & ~MNI_LAYER_VESSELS,
    });
    expect(noVessels.vesselProb).toBe(0);
    expect(noVessels.collisionCount).toBeLessThan(runA.collisionCount);

    // Disable all layers -> 0 collisions across every category
    const noneActive = runHybridMniMonteCarlo(grid, { ...baseParams, activeMask: 0 });
    expect(noneActive.collisionCount).toBe(0);
    expect(noneActive.detCollision).toBe(false);
    expect(noneActive.vesselProb).toBe(0);
    expect(noneActive.tractProb).toBe(0);
    expect(noneActive.ventricleProb).toBe(0);
    expect(noneActive.deepCriticalProb).toBe(0);
    expect(noneActive.skullProb).toBe(0);

    // Monotonicity: single layer subset <= full mask
    const deepOnly = runHybridMniMonteCarlo(grid, {
      ...baseParams,
      activeMask: MNI_LAYER_DEEP_CRITICAL,
    });
    expect(deepOnly.vesselProb).toBe(0);
    expect(deepOnly.tractProb).toBe(0);
    expect(deepOnly.ventricleProb).toBe(0);
    expect(deepOnly.skullProb).toBe(0);
    expect(deepOnly.collisionProbTotal).toBe(deepOnly.deepCriticalProb);
    expect(deepOnly.collisionCount).toBeLessThanOrEqual(runA.collisionCount);
  });
});
