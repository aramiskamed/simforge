# SimForge: Neuro-Corridor

**Pre-clinical 3D Stochastic Trajectory, MNI152 Anatomy, Monro-Kellie Biomechanics & Perioperative Optimization Sandbox — Powered by Gemini 3.5 Flash & Dual-Language TypeScript + Blood `v0.0.30` WASM**

- **Live Public Demo (Zero Login / Zero Paywall):** https://simforge-eight.vercel.app
- **Source Repository:** https://github.com/aramiskamed/simforge
- **Built For:** Google DeepMind & Cerebral Valley — *Build the future with the Gemini API: New Year Virtual Hackathon*

> **COMPLIANCE DISCLAIMER: Synthetic Parametric Anatomical Phantoms Only — Not for Clinical Use or Medical Advice.**
>
> SimForge operates exclusively on **Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)** derived from open academic research templates (FreeSurfer `fsaverage5`, ICBM152 2009c, AAL3v2) and analytical Signed Distance Fields (SDF). It provides zero medical advice, zero clinical diagnosis, zero patient-specific recommendations, and accepts no DICOM/MRI/CT patient uploads.

---

## Visual Tour (All 5 Engineering Stages Live in Browser)

| 16-Layer MNI152 PBR Atlas | Ghost Physics Monro-Kellie (`2.35×` Sag Proof) |
| :---: | :---: |
| ![MNI152 Opaque Cortex](shots/stage2_opaque_cortex.png) | ![Ghost Physics Park-Bench](shots/stage3_ghost_skull_parkbench.png) |
| **4 Pathologies & Langfitt Pressure-Volume Curve** | **4 Craniotomies, Durotomy & 6-Phase Pre/Intra/Post-Op** |
| ![Tuberculum Sellae Meningioma](shots/stage4_tuberculum_meningioma.png) | ![Pterional ACoA Clip](shots/stage5_pterional_clip_acoma.png) |

---

## Why SimForge?

Deterministic straight-line trajectory planning creates an illusion of safety. A naive corridor that clears every critical structure by `+3.1 mm` deterministically (`0.0%` collision) can suffer **39.4% to 50.8% hidden collision probability** once real physical perturbations are introduced:

- **Gravity-induced brain shift** (`5.0 mm` tissue displacement, constrained by the rigid cranial vault and falx/tentorium)
- **Entry registration uncertainty** (`σ_entry = 1.5 mm`)
- **Insertion angular deflection** (`σ_angle = 1.0°`)

**SimForge: Neuro-Corridor** unites five tightly coupled pre-clinical simulation layers in a 60fps interactive 3D WebGL workbench with a **runtime Gemini 3.5 Flash Vision + Function Calling closed loop** (`@google/genai`):

1. **Stage 1 — Stochastic 3D SDF Monte Carlo + Gemini Closed Loop:** Runs **10,000 perturbed trajectories** off the main thread in a Web Worker (~14 ms) while Gemini 3.5 Flash compiles natural-language constraints, visually inspects the 3D WebGL red collision cloud, proposes geometry-aware spherical entry corridors `(θ, φ)` via function calling, stress-tests the winner with adversarial red-team perturbations, and exports a **JSON Geometric Robustness Certificate**.
2. **Stage 2 — 16-Layer MNI152 PBR Anatomical Atlas + Hybrid 3D SDF Grid:** High-resolution `mni152_brain_atlas.glb` (`154,630` triangles, cortical sulci/gyri, Circle of Willis, ICA/MCA/ACA/Basilar, sinuses, ventricles, deep nuclei, brainstem, cerebellum) paired with a quantized 3-channel Euclidean 3D SDF grid (`SFG2`, `67×65×77`) and 36 neurovascular chains (226 capsule segments). Includes interactive 3-axis clipping planes, opacity controls, and MNI RAS coordinates.
3. **Stage 3 — Adjacent Structures, Visual Strip vs. Ghost Physics & XPBD Monro-Kellie Solver:** Adds rigid cranium, Falx Cerebri, Tentorium Cerebelli with tentorial incisura, CSF cisterns, cranial nerves (CN II, III, V, VII–VIII), and foramen magnum rim. Users can **visually strip** the skull or dura to see inside **while keeping their mechanical boundary forces active ("Ghost Physics")**—proving a **2.35× sag amplification** (`4.72 mm → 11.20 mm` midline shift) if rigid cranial confinement is removed—plus a 6-position surgical head-angle sweep predictor (Supine, Prone, Park-Bench, Lateral, Sitting, Pterional).
4. **Stage 4 — 4 Classic Neurovascular & Oncologic Pathologies + Langfitt Homeostasis:** Parametric 3D models and coupled ICP/CPP/CBF equilibrium solvers for **Tuberculum Sellae Meningioma** (optic chiasm tenting), **Intraventricular Tumor** (Foramen of Monro obstruction with dynamic 3D ventricular hydrocephalus dilation), **ACoA Aneurysm** (Laplace wall stress + systolic pulsation), and **Moyamoya Vasculopathy** (44 lenticulostriate collaterals + cerebrovascular reserve), with live Chronic vs. Acute A/B comparison on an interactive Langfitt Pressure-Volume SVG curve.
5. **Stage 5 — 4 Craniotomies, Durotomy & 6-Phase Pre/Intra/Post-Op Dynamics:** Simulates **Pterional (Frontotemporal)**, **Supraorbital Keyhole**, **Interhemispheric Transcallosal**, and **Retrosigmoid Suboccipital** approaches across all 6 perioperative phases (`Pre-Op` → `Craniotomy` → `Durotomy` → `CSF & Retraction` → `Lesion Intervention` → `Post-Op`), rendering lifted bone flaps, folded dural leaflets, dual retractor blades, titanium aneurysm clips, STA-MCA bypass grafts, and post-op subdural pneumocephalus, with downloadable **JSON Perioperative Certificates**.

---

## Closed-Loop Runtime Architecture

```mermaid
flowchart LR
    UI["Interactive 3D Viewport (~80% Area)<br/>(Three.js / R3F · 16-Layer MNI152 · 60fps)"]
    Worker["Web Worker Physics & Monte Carlo<br/>(@simforge/sim-core-ts · 10k rays / ~14ms)<br/>+ Parity-Verified Blood v0.0.30 WASM (90.6 KiB)"]
    Snap["WebGL PNG Snapshot<br/>+ Compact Telemetry JSON"]

    subgraph Gemini["Next.js Server Routes (@google/genai · gemini-3.5-flash · Zod)"]
        C1["POST /api/gemini/compile-constraints<br/>NL Goal → JSON Bounds & Weights"]
        C2["POST /api/gemini/optimize-corridor<br/>Vision + Function Calling<br/>propose_candidate_corridors(4)"]
        C3["POST /api/gemini/red-team<br/>2 Adversarial Perturbations<br/>+ Server Stress Test"]
        C4["POST /api/gemini/plan-scenario<br/>Stages 3–5 Vision + Function Calling<br/>apply_perioperative_plan + Physics Verifier"]
    end

    Cert["JSON Robustness & Perioperative<br/>Certificates (PASS / CONDITIONAL_PASS / FAIL)"]

    UI -->|"Entry (θ, φ), Anatomy, Ghost Mask, Pathology, Surgery"| Worker
    Worker -->|"LineSegments, XPBD Shift, Langfitt ICP, 6-Phase Timeline"| UI
    UI -->|"Natural-Language Goal"| C1
    C1 -->|"Updated Physics Bounds"| UI
    UI -->|"Loop up to 3 iters until risk < 1%"| Snap
    Snap --> C2
    C2 -->|"4 Clamped (θ, φ) Candidates + Visual Diagnosis"| Worker
    Worker -->|"Winning Corridor (<1% Risk)"| C3
    C3 -->|"Adversarial Stress-Test + Residual Risk"| Cert
```

---

## Dual-Language Core: TypeScript vs. Blood `v0.0.30` (All 5 Stages)

Every simulation kernel in SimForge is implemented twice—once in pure **TypeScript** (`packages/sim-core-ts`) for instant browser/Vercel execution, and once in **[Blood `v0.0.30`](https://github.com/anomalyco/blood)** (`packages/sim-blood`) compiled to a single **zero-import, zero-`unsafe`, 90.6 KiB freestanding `wasm32` binary** (`35.8 KiB` gzipped) and native x86_64 ELF.

| Stage | Simulation Kernel | Node v24 V8 TS | Blood `v0.0.30` WASM32 | Blood `v0.0.30` Native | WASM Speedup | Native Speedup | Max Numeric Parity Diff |
| :---: | :--- | ---: | ---: | ---: | :---: | :---: | :---: |
| **1** | Analytical 3D SDF Monte Carlo (`10k` rays × `25` steps) | `13.84 ms` | `10.61 ms` | `8.29 ms` | **`1.30×`** | **`1.67×`** | `0` (bit-exact) |
| **2** | Hybrid MNI152 3D SDF Grid + 226-Seg Capsule Tree (`10k` rays) | `50.70 ms` | `33.19 ms` | `31.49 ms` | **`1.53×`** | **`1.61×`** | `0` (exact) |
| **3** | 36-Node 20-Iter XPBD Monro-Kellie + Ghost Physics (`1k` solves) | `4.81 ms` | `3.94 ms` | `3.29 ms` | **`1.22×`** | **`1.46×`** | `0` (`1,260` values) |
| **4** | 4-Pathology Homeostasis + 25-Pt Langfitt Curve (`10k` solves) | `19.83 ms` | `7.38 ms` | `6.64 ms` | **`2.69×`** | **`2.99×`** | `0` scalar / `2.84e-14` curve |
| **5** | 4-Craniotomy 6-Phase Perioperative Timeline (`10k` timelines) | `17.85 ms` | `3.32 ms` | `2.07 ms` | **`5.38×`** | **`8.64×`** | `2.78e-17` (`624` values) |

- **Unified WASM Artifact:** `packages/sim-blood/dist/sim_blood.wasm` — **`90,555 B`** raw / **`35,785 B`** gzipped · **0 host imports** · **0 `unsafe`** · **0 `blood lint` findings**.
- **Upstream Contributions to `anomalyco/blood`:** [`#14602`](https://github.com/anomalyco/blood/issues/14602) (`--emit-dts` for `wasm32`), [`#14603`](https://github.com/anomalyco/blood/issues/14603) (`blood doctor` LLVM preflight), and [`#14604`](https://github.com/anomalyco/blood/issues/14604) (full 5-stage field report & benchmarks). See [`docs/blood-v0.0.30-field-report.md`](docs/blood-v0.0.30-field-report.md).

---

## Calibrated Stochastic Corridor Phantoms

| Phantom ID | Naive Entry `(θ, φ)` | Deterministic Risk | Stochastic Risk (10k rays) | Optimized Safe `(θ, φ)` | Safe Stochastic Risk |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `phantom-sylvian` | `(68°, 18°)` | `0.0%` (`+3.14 mm`) | **39.44%** (`brain_shift`) | `(32°, 46°)` | **0.00%** (`P95 +5.02 mm`) |
| `phantom-skullbase` | `(74°, 44°)` | `0.0%` (`+3.15 mm`) | **44.20%** (`brain_shift`) | `(28°, 66°)` | **0.02%** (`P95 +3.55 mm`) |
| `phantom-ventricular` | `(70°, -158°)` | `0.0%` (`+2.99 mm`) | **45.26%** (`brain_shift`) | `(28°, 148°)` | **0.10%** (`P95 +2.93 mm`) |

---

## Monorepo Structure

```text
simforge/
├── apps/web/                         # Next.js 15 App Router + Three.js + Web Worker + @google/genai
│   ├── public/anatomy/               # 16-layer mni152_brain_atlas.glb (2.75 MB) + mni152_sdf_grid.bin (1.96 MB)
│   ├── src/app/api/gemini/           # compile-constraints, optimize-corridor, red-team (gemini-3.5-flash)
│   ├── src/components/               # ComplianceBanner, NeuroViewport3D, MniAnatomyAtlasMesh,
│   │                                 # PathologyMesh3D, SurgicalApproach3D, SimForgeWorkbench
│   ├── src/lib/                      # gemini-schemas (Zod), gemini-client, worker-client
│   ├── src/workers/                  # Dedicated Monte Carlo & SDF Web Worker
│   └── tests/                        # 16 Vitest API contract, clamping, rate-limiter, and compliance tests
├── packages/sim-core-ts/             # Pure TypeScript SDF, Hybrid MNI Grid, XPBD Biomechanics,
│                                     # Pathology Homeostasis & 6-Phase Craniotomy solvers (41 unit tests)
├── packages/sim-blood/               # Parity-verified Blood v0.0.30 dual-language engine (23 tests, 400 Tape cases)
├── tools/anatomy-pipeline/           # Reproducible Python/nilearn/trimesh MNI152 PBR + SDF generator
├── docs/blood-v0.0.30-field-report.md
└── shots/                            # Verified headless WebGL captures across Stages 1–5
```

---

## Quickstart & Verification

```bash
# 1. Install dependencies
npm install

# 2. Launch locally (defaults to gemini-3.5-flash)
GEMINI_API_KEY=your_api_key_here npm run dev

# 3. Run full verification suite
npm test                                  # 41/41 @simforge/sim-core-ts unit tests
cd apps/web && npx vitest run && cd ..    # 16/16 Gemini API & compliance tests
npm run typecheck                         # Strict tsc --noEmit across workspaces
npm run build                             # Production Next.js build
```

*(Optional Blood `v0.0.30` verification, if `blood` + `clang`/`lld` are installed:)*

```bash
cd packages/sim-blood
blood test --seeds 50                     # 23/23 tests (400/400 std.Tape property cases)
blood lint .                              # 0 findings
```

---

## Zero-Login Vercel Deployment

1. Import this repository into Vercel with **Root Directory** = `apps/web`.
2. Add `GEMINI_API_KEY` in **Project Settings → Environment Variables** (optional `GEMINI_MODEL`, defaults to `gemini-3.5-flash`).
3. Deploy — public zero-login, zero-paywall access with built-in sliding-window IP rate limiting (`30 req / 10 min`) and optional session-only `X-Gemini-Api-Key` header override.

---

*Built for the Google DeepMind & Cerebral Valley Gemini API New Year Virtual Hackathon. Synthetic Parametric Anatomical Phantoms Only — Not for Clinical Use or Medical Advice.*
