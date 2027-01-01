# SimForge: Neuro-Corridor

**Pre-clinical 3D Stochastic Trajectory Optimization Sandbox for Surgical Robotics Research**

> **COMPLIANCE DISCLAIMER: Synthetic Parametric Anatomical Phantoms Only — Not for Clinical Use or Medical Advice.**
>
> SimForge operates exclusively on **Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)** represented as analytical Signed Distance Field (SDF) geometric primitives. It provides zero medical advice, zero clinical diagnosis, zero patient-specific recommendations, and accepts no DICOM/MRI/CT patient uploads.

---

## Why SimForge?

Deterministic straight-line trajectory planning creates an illusion of safety. A naive corridor that clears every critical structure by `+3.1 mm` deterministically (`0.0%` collision) can suffer **39.4% to 45.3% hidden collision probability** once realistic physical perturbations are introduced:

- **Gravity-induced brain shift** (e.g., `5.0 mm` downward tissue displacement)
- **Entry registration uncertainty** (`σ_entry = 1.5 mm`)
- **Insertion angular deflection** (`σ_angle = 1.0°`)

**SimForge: Neuro-Corridor** couples a real-time **10,000-sample analytical SDF Monte Carlo Web Worker (~14 ms)** with a **runtime Gemini Vision + Function Calling closed loop** (`@google/genai`) that visually inspects the 3D WebGL failure cloud, proposes geometry-aware spherical entry corridors `(θ, φ)`, verifies them in the browser worker, and runs adversarial red-team stress tests to issue a downloadable **JSON Geometric Robustness Certificate**.

---

## Closed-Loop Architecture

```mermaid
flowchart LR
    UI["Interactive 3D Viewport<br/>(Three.js / React Three Fiber · 60fps)"]
    Worker["Web Worker Monte Carlo Engine<br/>(@simforge/sim-core-ts · 10k rays / 14ms)"]
    Snap["WebGL PNG Snapshot<br/>+ Compact Telemetry JSON"]

    subgraph Gemini["Next.js Server Routes (@google/genai · Strict Zod Validation)"]
        C1["POST /api/gemini/compile-constraints<br/>NL Goal → JSON Bounds & Weights"]
        C2["POST /api/gemini/optimize-corridor<br/>Vision + Function Calling<br/>propose_candidate_corridors(4)"]
        C3["POST /api/gemini/red-team<br/>2 Adversarial Perturbations<br/>+ Server Stress Test"]
    end

    Cert["Geometric Robustness Certificate<br/>(PASS / CONDITIONAL_PASS / FAIL · JSON Export)"]

    UI -->|"Entry (θ, φ) & Perturbations"| Worker
    Worker -->|"Float32Array LineSegments<br/>(Green Safe / Red Colliding)"| UI
    UI -->|"Natural-Language Goal"| C1
    C1 -->|"Updated Physics Bounds"| UI
    UI -->|"Loop up to 3 iters until risk < 1%"| Snap
    Snap --> C2
    C2 -->|"4 Clamped (θ, φ) Candidates<br/>+ Visual Diagnosis & Tool Trace"| Worker
    Worker -->|"Best Corridor (<1% Risk)"| C3
    C3 -->|"Stress-Test Metrics & Residual Risk"| Cert
```

---

## Key Features & Calibrated Phantoms

All three built-in **Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)** are pre-calibrated inside an `80 mm` cranial hemisphere with analytical `vessel`, `tract`, `ventricle`, and `skull_boundary` SDF primitives (`sdSphere`, `sdCapsule`):

| Phantom ID | Naive Entry `(θ, φ)` | Deterministic Risk | Stochastic Risk (10k rays) | Optimized Safe `(θ, φ)` | Safe Stochastic Risk |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `phantom-sylvian` | `(68°, 18°)` | `0.0%` (`+3.14 mm`) | **39.44%** (`brain_shift`) | `(32°, 46°)` | **0.00%** (`P95 +5.02 mm`) |
| `phantom-skullbase` | `(74°, 44°)` | `0.0%` (`+3.15 mm`) | **44.20%** (`brain_shift`) | `(28°, 66°)` | **0.02%** (`P95 +3.55 mm`) |
| `phantom-ventricular` | `(70°, -158°)` | `0.0%` (`+2.99 mm`) | **45.26%** (`brain_shift`) | `(28°, 148°)` | **0.10%** (`P95 +2.93 mm`) |

### Performance
- **Seeded Determinism**: Mulberry32 PRNG + Box-Muller Gaussian sampling across 25 points per ray guarantees 100% reproducible Monte Carlo telemetry.
- **Interactive Speed**: `10,000` perturbed trajectories execute in **~14 ms median** (~713k samples/sec) off the main thread in a dedicated Web Worker while Three.js renders representative `LineSegments` at 60 fps.

---

## Monorepo Structure

```text
simforge/
├── apps/web/                   # Next.js 15 App Router + Three.js + Web Worker + @google/genai routes
│   ├── src/app/api/gemini/     # compile-constraints, optimize-corridor, red-team
│   ├── src/components/         # ComplianceBanner, NeuroViewport3D, SimForgeWorkbench
│   ├── src/lib/                # gemini-schemas (Zod + @google/genai), gemini-client, worker-client
│   ├── src/workers/            # Dedicated Monte Carlo Web Worker
│   └── tests/                  # Vitest API contract, clamping, rate-limiter, and compliance tests
└── packages/sim-core-ts/       # Pure TypeScript SDF + Seeded Monte Carlo engine & benchmarks
```

---

## Quickstart

### Prerequisites
- Node.js `>= 20` (tested on Node 24)
- A Google Gemini API key (`GEMINI_API_KEY`) for the live closed-loop AI endpoints (the 3D Monte Carlo simulation sandbox itself runs 100% locally in the browser even without a key; users can also optionally supply a session-only key in the UI drawer).

### Install & Run Locally

```bash
# 1. Install monorepo dependencies
npm install

# 2. Launch the development server
GEMINI_API_KEY=your_api_key_here npm run dev
```

Open `http://localhost:3000` in your browser.

### Tests, Typecheck & Benchmarks

```bash
# Run core SDF & Monte Carlo math unit tests
npm test

# Run Next.js Gemini API route & Zod contract tests
cd apps/web && npx vitest run && cd ..

# Run strict TypeScript typechecking across all workspaces
npm run typecheck

# Run 10k & 100k Monte Carlo throughput benchmark
npm run bench

# Build production bundle
npm run build
```

---

## Zero-Login Vercel Deployment

SimForge is designed for public, zero-login, zero-paywall deployment on Vercel:

1. Import this repository into Vercel and set the **Root Directory** to `apps/web` (or configure monorepo build command `npm run build --workspace=@simforge/web` from root).
2. Add one server-side environment variable in **Project Settings → Environment Variables**:
   - `GEMINI_API_KEY` — your Google AI Studio Gemini API key.
   - *(Optional)* `GEMINI_MODEL` — defaults to `gemini-3.5-flash`.
3. Deploy. No authentication, database, or external storage is required; all Gemini routes include built-in sliding-window IP rate limiting (`30 req / 10 min`) and an optional per-session `X-Gemini-Api-Key` override header.

---

*Built for the Google DeepMind & Cerebral Valley Gemini API New Year Virtual Hackathon. Synthetic Parametric Anatomical Phantoms Only — Not for Clinical Use or Medical Advice.*
