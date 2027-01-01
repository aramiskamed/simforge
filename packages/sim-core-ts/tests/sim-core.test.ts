import { describe, expect, it } from "vitest";
import {
  DEFAULT_PERTURBATION_PARAMS,
  PHANTOMS,
  PHANTOM_SYLVIAN,
  SeededRng,
  distanceVec3,
  entryPointToSpherical,
  evaluateDeterministicCorridor,
  getPhantomById,
  runMonteCarloBatch,
  sdCapsule,
  sdSphere,
  sphericalToEntryPoint,
} from "../src/index";

describe("Analytical SDF primitives & spherical transforms", () => {
  it("computes exact sphere signed distance", () => {
    expect(sdSphere([0, 0, 0], [0, 0, 0], 5)).toBeCloseTo(-5, 6);
    expect(sdSphere([5, 0, 0], [0, 0, 0], 5)).toBeCloseTo(0, 6);
    expect(sdSphere([8, 4, 0], [0, 4, 0], 5)).toBeCloseTo(3, 6);
  });

  it("computes exact capsule signed distance along body and endpoints", () => {
    // Capsule along X from [0,0,0] to [10,0,0] with radius 2
    expect(sdCapsule([5, 0, 0], [0, 0, 0], [10, 0, 0], 2)).toBeCloseTo(-2, 6);
    expect(sdCapsule([5, 5, 0], [0, 0, 0], [10, 0, 0], 2)).toBeCloseTo(3, 6);
    // Beyond endpoint A
    expect(sdCapsule([-3, 4, 0], [0, 0, 0], [10, 0, 0], 2)).toBeCloseTo(3, 6);
    // Beyond endpoint B
    expect(sdCapsule([14, 3, 0], [0, 0, 0], [10, 0, 0], 2)).toBeCloseTo(3, 6);
  });

  it("round-trips spherical entry coordinates on upper skull hemisphere", () => {
    const cases = [
      { thetaDeg: 28, phiDeg: 58 },
      { thetaDeg: 68, phiDeg: 18 },
      { thetaDeg: 70, phiDeg: -158 },
      { thetaDeg: 45, phiDeg: 135 },
    ];
    for (const c of cases) {
      const pt = sphericalToEntryPoint(c.thetaDeg, c.phiDeg, 80);
      expect(distanceVec3(pt, [0, 0, 0])).toBeCloseTo(80, 6);
      expect(pt[1]).toBeGreaterThanOrEqual(0);
      const back = entryPointToSpherical(pt);
      expect(back.thetaDeg).toBeCloseTo(c.thetaDeg, 5);
      expect(back.phiDeg).toBeCloseTo(c.phiDeg, 5);
      expect(back.radiusMm).toBeCloseTo(80, 5);
    }
  });
});

describe("Seeded PRNG & Monte Carlo reproducibility", () => {
  it("produces identical sequences for identical seeds", () => {
    const rngA = new SeededRng(12345);
    const rngB = new SeededRng(12345);
    for (let i = 0; i < 100; i++) {
      expect(rngA.nextGaussian()).toBe(rngB.nextGaussian());
    }
  });

  it("returns bit-identical Monte Carlo outputs for identical seed", () => {
    const req = {
      phantomId: PHANTOM_SYLVIAN.id,
      entryPoint: PHANTOM_SYLVIAN.naiveEntryPoint,
      targetPoint: PHANTOM_SYLVIAN.target.center,
      ...DEFAULT_PERTURBATION_PARAMS,
      numSamples: 2000,
      seed: 2027,
    };

    const resA = runMonteCarloBatch(req);
    const resB = runMonteCarloBatch(req);

    expect(resA.collisionCount).toBe(resB.collisionCount);
    expect(resA.collisionProbTotal).toBe(resB.collisionProbTotal);
    expect(resA.minDistanceP95Mm).toBe(resB.minDistanceP95Mm);
    expect(resA.dominantFailureFactor).toBe(resB.dominantFailureFactor);
    expect(Array.from(resA.safeLinePositions)).toEqual(
      Array.from(resB.safeLinePositions),
    );
    expect(Array.from(resA.collidingLinePositions)).toEqual(
      Array.from(resB.collidingLinePositions),
    );
  });
});

describe("Calibrated Synthetic Parametric Anatomical Phantoms", () => {
  it("exposes all 3 phantoms with required anatomical categories inside 80mm cranial frame", () => {
    expect(PHANTOMS).toHaveLength(3);
    for (const phantom of PHANTOMS) {
      expect(getPhantomById(phantom.id)).toBe(phantom);
      expect(phantom.skullBoundary.radiusMm).toBe(80);
      expect(phantom.target.center[1]).toBeGreaterThanOrEqual(-10);
      expect(distanceVec3(phantom.target.center, [0, 0, 0])).toBeLessThan(80);

      const categories = new Set(phantom.structures.map((s) => s.category));
      expect(categories.has("vessel")).toBe(true);
      expect(categories.has("tract")).toBe(true);
      expect(categories.has("ventricle")).toBe(true);
      expect(categories.has("skull_boundary")).toBe(true);
    }
  });

  it.each([
    "phantom-sylvian",
    "phantom-skullbase",
    "phantom-ventricular",
  ] as const)(
    "%s: naive corridor has 0%% deterministic collision yet 32%%-48%% stochastic collision",
    (id) => {
      const phantom = getPhantomById(id);
      const det = evaluateDeterministicCorridor(
        phantom,
        phantom.naiveEntryPoint,
        phantom.target.center,
        DEFAULT_PERTURBATION_PARAMS.cannulaRadiusMm,
        DEFAULT_PERTURBATION_PARAMS.safetyMarginMm,
      );
      expect(det.collision).toBe(false);
      expect(det.minClearanceMm).toBeGreaterThan(0);

      const mc = runMonteCarloBatch({
        phantomId: phantom.id,
        entryPoint: phantom.naiveEntryPoint,
        targetPoint: phantom.target.center,
        ...DEFAULT_PERTURBATION_PARAMS,
      });

      expect(mc.deterministicCollision).toBe(false);
      expect(mc.deterministicMinClearanceMm).toBeGreaterThan(0);
      expect(mc.collisionProbTotal).toBeGreaterThanOrEqual(0.32);
      expect(mc.collisionProbTotal).toBeLessThanOrEqual(0.48);
      expect(mc.dominantFailureFactor).toBe("brain_shift");
      expect(mc.safeRayCount + mc.collidingRayCount).toBeLessThanOrEqual(400);
      expect(mc.safeLinePositions.length).toBe(mc.safeRayCount * 6);
      expect(mc.collidingLinePositions.length).toBe(mc.collidingRayCount * 6);
    },
  );

  it.each([
    "phantom-sylvian",
    "phantom-skullbase",
    "phantom-ventricular",
  ] as const)(
    "%s: has a reachable safe entry angle achieving < 1%% stochastic collision",
    (id) => {
      const phantom = getPhantomById(id);
      const safeEntry = sphericalToEntryPoint(
        phantom.recommendedSafeSpherical.thetaDeg,
        phantom.recommendedSafeSpherical.phiDeg,
        phantom.skullBoundary.radiusMm,
        phantom.skullBoundary.center,
      );

      const mc = runMonteCarloBatch({
        phantomId: phantom.id,
        entryPoint: safeEntry,
        targetPoint: phantom.target.center,
        ...DEFAULT_PERTURBATION_PARAMS,
      });

      expect(mc.deterministicCollision).toBe(false);
      expect(mc.collisionProbTotal).toBeLessThan(0.01);
      expect(mc.minDistanceP95Mm).toBeGreaterThan(0);
    },
  );

  it("completes 10,000 stochastic samples in < 250 ms", () => {
    // Warm up JIT once
    runMonteCarloBatch({
      phantomId: PHANTOM_SYLVIAN.id,
      entryPoint: PHANTOM_SYLVIAN.naiveEntryPoint,
      targetPoint: PHANTOM_SYLVIAN.target.center,
      ...DEFAULT_PERTURBATION_PARAMS,
      numSamples: 500,
    });

    const mc = runMonteCarloBatch({
      phantomId: PHANTOM_SYLVIAN.id,
      entryPoint: PHANTOM_SYLVIAN.naiveEntryPoint,
      targetPoint: PHANTOM_SYLVIAN.target.center,
      ...DEFAULT_PERTURBATION_PARAMS,
      numSamples: 10000,
    });

    expect(mc.numSamples).toBe(10000);
    expect(mc.elapsedMs).toBeLessThan(250);
  });
});
