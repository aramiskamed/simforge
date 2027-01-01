# Milestone M1 — Core Math Engine & Monorepo Scaffold

## Summary
Initialized the npm workspaces monorepo for **SimForge: Neuro-Corridor** (`packages/sim-core-ts` and `apps/web`), implemented the deterministic analytical Signed Distance Field (SDF) and seeded stochastic Monte Carlo engine, calibrated 3 **Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)**, and verified the Next.js 15 + React 19 + Tailwind CSS v4 + React Three Fiber v9 scaffold.

## Key Deliverables
- **Monorepo Root (`/opt/simforge/package.json`)**: Workspaces `packages/sim-core-ts` (`@simforge/sim-core-ts`) and `apps/web` (`@simforge/web`), with `dev`, `build`, `test`, `typecheck`, and `bench` scripts.
- **Core Math (`packages/sim-core-ts/src/`)**:
  - `types.ts`: Strict TypeScript interfaces for phantoms, spherical entry coordinates, perturbation requests, Monte Carlo telemetry, candidate corridors, compiled constraints, red-team scenarios, and robustness certificates.
  - `sdf.ts`: Analytical `sdSphere`, `sdCapsule`, `sdStructure`, `sphericalToEntryPoint`, `entryPointToSpherical`, `distanceVec3`, and `evaluateDeterministicCorridor`.
  - `phantoms.ts`: 3 calibrated synthetic phantoms (`phantom-sylvian`, `phantom-skullbase`, `phantom-ventricular`) within an 80 mm cranial hemisphere, containing `vessel`, `tract`, `ventricle`, and `skull_boundary` structures.
  - `monte-carlo.ts`: Zero-allocation SoA typed-array hot loop with Mulberry32 + Box-Muller seeded PRNG (`SeededRng`), evaluating 25 points per perturbed trajectory, computing per-structure/per-category collision rates, 5th-percentile worst-case clearance (`minDistanceP95Mm`), dominant failure-factor attribution, and compact `Float32Array` `LineSegments` buffers (up to 400 rays).
- **Web App Scaffold (`apps/web/`)**: Minimal Next.js 15 App Router + TypeScript + Tailwind CSS v4 setup with `transpilePackages: ["@simforge/sim-core-ts"]`, compliance disclaimer banner, and zero peer dependency conflicts.

## Verification & Benchmarks
- **Unit Tests**: `vitest` 13/13 passed via `aralab-chronicle gate-wrap` (logged `FAIL -> PASS` calibration cycle).
- **Typecheck & Build**: `tsc --noEmit` clean in both workspaces; `next build` succeeded cleanly.
- **Performance (`node v24.22.3`)**:
  - `10,000` samples: **14.02 ms median** (~713k samples/sec; target `< 250 ms`)
  - `100,000` samples: **183.27 ms median** (~546k samples/sec)
- **Calibrated Phantom Results (`sigmaEntryMm=1.5, sigmaAngleDeg=1.0, brainShiftMeanMm=5.0, cannulaRadiusMm=1.5, safetyMarginMm=1.0`)**:
  - `phantom-sylvian`: Naive (`θ=68°, φ=18°`) → 0% deterministic (`+3.144 mm`), **39.44%** stochastic (`brain_shift`); Safe (`θ=32°, φ=46°`) → **0.00%** stochastic (`P95 = +5.020 mm`).
  - `phantom-skullbase`: Naive (`θ=74°, φ=44°`) → 0% deterministic (`+3.151 mm`), **44.20%** stochastic (`brain_shift`); Safe (`θ=28°, φ=66°`) → **0.02%** stochastic (`P95 = +3.545 mm`).
  - `phantom-ventricular`: Naive (`θ=70°, φ=-158°`) → 0% deterministic (`+2.993 mm`), **45.26%** stochastic (`brain_shift`); Safe (`θ=28°, φ=148°`) → **0.10%** stochastic (`P95 = +2.928 mm`).
