# Blood `v0.0.30` Field Report & Upstream Issues (SimForge: Neuro-Corridor)

> **Date:** 2027-01-01 · **Toolchain:** `blood 0.0.30 (#b47e811c, store vintage #0a10e4f8)` · **Host:** Linux x86_64 (`clang/lld 18.1.3`, `node v24.22.3`)

## Upstream Issues Filed on `anomalyco/blood`

| Issue | Area | Title | Status |
| :---: | :--- | :--- | :--- |
| [#14602](https://github.com/anomalyco/blood/issues/14602) | `cli` / `wasm32` | Add `--emit-dts` (TypeScript declarations) for `wasm32` `cdylib` builds alongside `--emit-header` | Filed |
| [#14603](https://github.com/anomalyco/blood/issues/14603) | `cli` / `install` | Add `blood doctor` / `install.sh` preflight check for required LLVM toolchain (`clang >= 16`, `lld`/`wasm-ld`) | Filed |
| [#14604](https://github.com/anomalyco/blood/issues/14604) | `benchmarks` / `field-report` | SimForge 3D SDF Monte Carlo in Blood 0.0.30 vs Node v24 V8 TS (30.2 KiB 0-import `wasm32`, `1.30x` WASM / `1.67x` Native, bit-exact parity) | Filed |

## Highlights (Where Blood Shone)

1. **`@derive(std.SoA)` + `.view_of()`** replaced ~50 lines of manual `Float64Array`/`Uint8Array` packing from TypeScript with compiler-generated Structure-of-Arrays layouts.
2. **Refinement Types (`where`) + `ensures`** moved physical domain invariants (`PositiveMm`, `NonNegativeMm`, `PolarAngleDeg`, `SampleCount`, `RayStepCount`) from runtime checks into the type boundary.
3. **Zero-Cost Typed Effects (`service CorridorAudit` / `layer` / `needs`)** kept `run_monte_carlo_batch` mathematically pure while allowing `CorridorAudit.Null` (WASM/bench) and `CorridorAudit.Stdio` (CLI).
4. **Built-in `std.Tape` Property Testing** verified 200 randomized geometric/monotonicity cases (`blood test --seeds 50`) with zero external libraries.
5. **Layout-Aware Linter (`lint[large_copy_struct]`)** computed exact struct sizes (72 B, 120 B) and guided us toward affine borrow-by-default structs.
6. **Freestanding WASM32 Footprint & Parity:** `30,898 B` raw (`12,761 B` gzipped), **0 host imports**, **0 `unsafe`**, `maxAbsDiff = 0` across all 6 corridors, **`1.30x` faster than Node v24 V8 TS** in WASM and **`1.67x–1.84x` faster** in Native x86_64 ELF (`1.25M+` trajectories/s).

## Real Friction & Next Stress Tests (SimForge Stages 2–5)

- **Stage 2 (Mesh BVH + 3D Trilinear SDF Grids):** Will stress-test Blood's `wasm32` SIMD (`std.simd`, related to upstream `#5306`) and counted-loop overflow elision (`#3593`) on 50k–200k triangle anatomical meshes.
- **Stage 3–5 (XPBD Tetrahedral Biomechanics, Monro-Kellie Ghost Physics, Pathology Homeostasis & Craniotomies):** Will test Blood's linear-memory throughput and SoA constraint solvers under real-time 60fps browser deformation budgets.
