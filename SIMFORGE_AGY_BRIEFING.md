# AGY MASTER BRIEFING — SIMFORGE: NEURO-CORRIDOR

## 1. Mission & Strict Compliance Guardrails
Build **SimForge: Neuro-Corridor**, a pre-clinical 3D stochastic trajectory optimization sandbox for surgical robotics research, targeting the Google DeepMind & Cerebral Valley Gemini API New Year Virtual Hackathon.

CRITICAL COMPLIANCE RULES (DO NOT VIOLATE):
1. NO medical advice, NO diagnosis, NO clinical treatment recommendations, NO patient data, and NO DICOM/MRI/CT file upload features.
2. All 3D scenes MUST be labeled as **Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)**.
3. Display a persistent, subtle top banner in the UI:
   "Research & Robotics Geometry Sandbox — Synthetic Phantoms Only. Not for Clinical Use or Medical Advice."
4. The UI MUST be an interactive 3D viewport (~80% screen area) with floating simulation controls and live Gemini tool-call telemetry — NEVER a static KPI dashboard.
5. All UI text, documentation, and comments MUST be in English.
6. The app MUST call the **Gemini API (`@google/genai`) at runtime** and be publicly deployable on Vercel with ZERO login and ZERO paywall.

## 2. Repository Structure (Dual-Track Monorepo)
Create the following structure:
- `apps/web/` — Next.js (App Router, TypeScript, Tailwind CSS) + Three.js (`@react-three/fiber`, `@react-three/drei`) + Web Worker Monte Carlo SDF engine + `@google/genai` API routes.
- `packages/sim-core-ts/` — Pure TypeScript SDF + Monte Carlo engine (`Float32Array`, seeded PRNG, `vitest` unit tests) shared by the Web Worker and benchmarks.
- `packages/sim-blood/` — Parallel Blood (`anomalyco/blood`) implementation of the exact same SDF + Monte Carlo contract, compiled to WebAssembly (`wasm-ld`), with `@derive(Copy, std.SoA)`, refinement types (`where`), and property-based tests (`std.Tape`).

Build **Track A (`apps/web` + `packages/sim-core-ts`)** to 100% completion first before touching Track B (`packages/sim-blood`).

## 3. Mathematical & Simulation Contract (`packages/sim-core-ts`)
Implement deterministic analytical Signed Distance Fields (SDF) in millimeters (normalized phantom coordinates):
- Primitives: `sdSphere(p, center, radius)` and `sdCapsule(p, a, b, radius)`.
- Provide 3 built-in synthetic phantoms (`phantom-sylvian`, `phantom-skullbase`, `phantom-ventricular`), each containing:
  - Target sphere (synthetic deep target)
  - Critical avoidance structures categorized as `vessel` (red-coral), `tract` (cyan), `ventricle` (translucent blue), and `skull_boundary` (entry surface hemisphere).
  - A pre-configured **Naive Shortest Corridor** that has 0% collision in deterministic straight-line mode, yet reveals **>30% hidden collision probability** under stochastic Monte Carlo perturbation (5 mm gravity brain shift + 1.5 mm registration error + 1.0 deg angular error).

Monte Carlo Worker (`runMonteCarloBatch`):
- Inputs: `phantomId`, `entryPoint [x,y,z]`, `targetPoint [x,y,z]`, `cannulaRadiusMm`, `safetyMarginMm`, `numSamples` (default 10000), `sigmaEntryMm`, `sigmaAngleDeg`, `brainShiftMeanMm`, `brainShiftVector [gx,gy,gz]`, `seed`.
- Use a deterministic seeded PRNG (e.g., Mulberry32 + Box-Muller Gaussian) so results are 100% reproducible.
- Evaluate 25 sample points along each perturbed trajectory segment against all avoidance SDFs.
- Outputs: `collisionProbTotal`, `collisionProbByStructure`, `minDistanceP95Mm`, `pathLengthMm`, `dominantFailureFactor`, `elapsedMs`, plus a compact `Float32Array` buffer of representative trajectories (colliding vs. safe) for 60 fps rendering in Three.js (`LineSegments`).

## 4. Runtime Gemini API Architecture (`apps/web/app/api/gemini/*`)
Use `@google/genai` (server-side only, reading `process.env.GEMINI_API_KEY`, with simple IP rate limiting and optional user-supplied key fallback header):
1. `POST /api/gemini/compile-constraints`:
   - Converts natural-language robotics constraints into a strict JSON schema (`responseSchema` + `zod`) defining objective weights, safety margins, and stochastic perturbation parameters.
2. `POST /api/gemini/optimize-corridor`:
   - Receives current Monte Carlo telemetry JSON + base64 PNG snapshot of the Three.js 3D canvas showing the failure cloud.
   - Uses Gemini Multimodal Vision + **Function Calling** (`propose_candidate_corridors`) to propose 4 new spherical entry angles `(theta, phi)` avoiding the observed collision vector, with brief geometric rationale.
   - Frontend executes all 4 candidates in the Web Worker and loops up to 3 iterations until `collisionProbTotal < 0.01` (1%).
3. `POST /api/gemini/red-team`:
   - Takes the winning corridor and generates 2 worst-case physical perturbation scenarios (e.g., lateral shift + 2x angular error) to run a final adversarial Monte Carlo stress test and output a structured Geometric Robustness Certificate.

## 5. Execution Milestones
- **M1 (Scaffold + Core Math):** Initialize Next.js + `packages/sim-core-ts`. Implement SDF primitives, seeded Monte Carlo engine, and 3 synthetic phantoms. Verify with `vitest` that Phantom 1's naive corridor has 0% deterministic collision and >30% stochastic collision, and completes 10,000 samples in <250 ms.
- **M2 (3D Viewport):** Build the Three.js translucent phantom viewer, real-time `LineSegments` trajectory cloud (green safe / red colliding), camera presets, and canvas PNG snapshot helper.
- **M3 (Gemini Runtime Loop):** Implement the 3 `@google/genai` endpoints with strict Zod validation, live tool-call trace drawer, and 1-click "Run Autonomous Optimization" flow.
- **M4 (Polish & Deploy):** Add before/after comparison toggle, JSON certificate export, compliance banner, README with architecture diagram, and verify clean production build (`next build`).
- **M5 (Track B — Blood Parallel Engine):** After M4 is green, follow the official skill from `https://github.com/anomalyco/blood` to implement `packages/sim-blood` matching the exact M1 contract, add `where` refinement types + `std.Tape` property tests, compile to WASM (`wasm-ld`), and add a benchmark harness comparing JS Worker vs. Blood WASM on 10k and 100k samples.

## 6. Autonomous Chronicle Recording (`aralab-chronicle`)
This repository is tracked by `aralab-chronicle` for the final YouTube Mini-Doc:
- Run tests/builds through `aralab-chronicle gate-wrap <cmd>` to auto-log `FAIL -> PASS` Boss Fights.
- Record major architecture trade-offs with `aralab-chronicle decision "..." --rejected "..." --why "..."`.
- Record notable bugs with `aralab-chronicle bug "..." --symptom "..." --cause "..." --fix "..."`.
- Attach visual proof screenshots with `aralab-chronicle snap <file> --act <act> --label "..."`.
