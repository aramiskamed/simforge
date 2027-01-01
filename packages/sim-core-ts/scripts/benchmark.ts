import {
  DEFAULT_PERTURBATION_PARAMS,
  PHANTOMS,
  runMonteCarloBatch,
  sphericalToEntryPoint,
} from "../src/index";

function benchSamples(numSamples: number, runs = 5): {
  numSamples: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  samplesPerSec: number;
} {
  const phantom = PHANTOMS[0]!;
  // Warm up JIT
  runMonteCarloBatch({
    phantomId: phantom.id,
    entryPoint: phantom.naiveEntryPoint,
    targetPoint: phantom.target.center,
    ...DEFAULT_PERTURBATION_PARAMS,
    numSamples: 1000,
  });

  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const res = runMonteCarloBatch({
      phantomId: phantom.id,
      entryPoint: phantom.naiveEntryPoint,
      targetPoint: phantom.target.center,
      ...DEFAULT_PERTURBATION_PARAMS,
      numSamples,
      seed: 42 + i,
    });
    times.push(res.elapsedMs);
  }
  times.sort((a, b) => a - b);
  const medianMs = times[Math.floor(times.length / 2)]!;
  return {
    numSamples,
    medianMs: Number(medianMs.toFixed(3)),
    minMs: Number(times[0]!.toFixed(3)),
    maxMs: Number(times[times.length - 1]!.toFixed(3)),
    samplesPerSec: Math.round((numSamples / medianMs) * 1000),
  };
}

const phantomSummary = PHANTOMS.map((phantom) => {
  const naive = runMonteCarloBatch({
    phantomId: phantom.id,
    entryPoint: phantom.naiveEntryPoint,
    targetPoint: phantom.target.center,
    ...DEFAULT_PERTURBATION_PARAMS,
  });
  const safeEntry = sphericalToEntryPoint(
    phantom.recommendedSafeSpherical.thetaDeg,
    phantom.recommendedSafeSpherical.phiDeg,
    phantom.skullBoundary.radiusMm,
    phantom.skullBoundary.center,
  );
  const safe = runMonteCarloBatch({
    phantomId: phantom.id,
    entryPoint: safeEntry,
    targetPoint: phantom.target.center,
    ...DEFAULT_PERTURBATION_PARAMS,
  });
  return {
    phantomId: phantom.id,
    naive: {
      spherical: phantom.naiveEntrySpherical,
      deterministicCollision: naive.deterministicCollision,
      deterministicMinClearanceMm: Number(naive.deterministicMinClearanceMm.toFixed(3)),
      stochasticCollisionProb: Number(naive.collisionProbTotal.toFixed(4)),
      minDistanceP95Mm: Number(naive.minDistanceP95Mm.toFixed(3)),
      dominantFailureFactor: naive.dominantFailureFactor,
      elapsedMs: Number(naive.elapsedMs.toFixed(3)),
    },
    safe: {
      spherical: phantom.recommendedSafeSpherical,
      deterministicCollision: safe.deterministicCollision,
      deterministicMinClearanceMm: Number(safe.deterministicMinClearanceMm.toFixed(3)),
      stochasticCollisionProb: Number(safe.collisionProbTotal.toFixed(4)),
      minDistanceP95Mm: Number(safe.minDistanceP95Mm.toFixed(3)),
      elapsedMs: Number(safe.elapsedMs.toFixed(3)),
    },
  };
});

const report = {
  engine: "sim-core-ts",
  runtime: `node ${process.version}`,
  timestamp: new Date().toISOString(),
  benchmarks: [benchSamples(10000, 7), benchSamples(100000, 3)],
  phantoms: phantomSummary,
};

console.log(JSON.stringify(report, null, 2));
