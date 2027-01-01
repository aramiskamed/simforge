# Blood `v0.0.30` Field Report & Upstream Issues (SimForge: Neuro-Corridor)

> **Date:** 2027-01-01 · **Toolchain:** `blood 0.0.30 (#b47e811c, store vintage #0a10e4f8)` · **Host:** Linux x86_64 (`clang/lld 18.1.3`, `node v24.22.3`)

## Upstream Issues Filed on `anomalyco/blood`

| Issue | Area | Title | Status |
| :---: | :--- | :--- | :--- |
| [#14602](https://github.com/anomalyco/blood/issues/14602) | `cli` / `wasm32` | Add `--emit-dts` (TypeScript declarations) for `wasm32` `cdylib` builds alongside `--emit-header` | Filed |
| [#14603](https://github.com/anomalyco/blood/issues/14603) | `cli` / `install` | Add `blood doctor` / `install.sh` preflight check for required LLVM toolchain (`clang >= 16`, `lld`/`wasm-ld`) | Filed |
| [#14604](https://github.com/anomalyco/blood/issues/14604) | `benchmarks` / `field-report` | SimForge 5-Stage Dual-Language Field Report in Blood `0.0.30` vs Node v24 V8 TS (`1.30x → 5.38x` WASM, `1.67x → 8.64x` Native) | Filed + [5-Stage Update](https://github.com/anomalyco/blood/issues/14604#issuecomment-8283689201) |

## Complete 5-Stage Benchmark & Parity Progression

All 5 simulation engines compile together into one freestanding `wasm32` binary (`packages/sim-blood/dist/sim_blood.wasm`):
**`90,555 B` raw / `35,785 B` gzipped · 0 host imports · 0 `unsafe` · 0 `blood lint` findings · `23/23` Blood tests (`400/400` `std.Tape` property cases)**.

| Stage | Simulation Workload | Node v24 V8 TS | Blood `0.0.30` WASM32 | Blood `0.0.30` Native | WASM Speedup | Native Speedup | Max Parity Diff |
| :---: | :--- | ---: | ---: | ---: | :---: | :---: | :---: |
| **1** | Analytical 3D SDF Monte Carlo (`10k` rays × `25` steps) | `13.84 ms` | `10.61 ms` | `8.29 ms` | **`1.30×`** | **`1.67×`** | `0` (exact) |
| **2** | Hybrid MNI152 3D SDF Grid + 226-Seg Capsule Tree (`10k` rays) | `50.70 ms` | `33.19 ms` | `31.49 ms` | **`1.53×`** | **`1.61×`** | `0` (exact) |
| **3** | 36-Node 20-Iter XPBD Monro-Kellie + Ghost Physics (`1k` solves) | `4.81 ms` | `3.94 ms` | `3.29 ms` | **`1.22×`** | **`1.46×`** | `0` (`1,260` values) |
| **4** | 4-Pathology Homeostasis + 25-Pt Langfitt Curve (`10k` solves) | `19.83 ms` | `7.38 ms` | `6.64 ms` | **`2.69×`** | **`2.99×`** | `0` scalar / `2.84e-14` curve |
| **5** | 4-Craniotomy 6-Phase Perioperative Timeline (`10k` timelines) | `17.85 ms` | `3.32 ms` | `2.07 ms` | **`5.38×`** | **`8.64×`** | `2.78e-17` (`624` values) |

## Highlights (Where Blood `v0.0.30` Shone)

1. **`@derive(std.SoA)` + `.view_of()`** replaced manual `Float64Array`/`Uint8Array` packing from TypeScript with compiler-generated Structure-of-Arrays layouts across SDF primitives, XPBD nodes, and vascular chains.
2. **Refinement Types (`where`) + `ensures`** enforced physical invariants (`PositiveMm`, `NonNegativeMm`, `PolarAngleDeg`, `SampleCount`, `RayStepCount`, `Progression01`, `Edema01`, `Drainage01`, `Retraction01`) directly at the type boundary.
3. **Zero-Cost Typed Effects (`service CorridorAudit` / `layer` / `needs`)** kept core physics pure while switching effortlessly between `CorridorAudit.Null` (WASM/bench) and `CorridorAudit.Stdio` (CLI).
4. **Built-in `std.Tape` Property Testing** verified **400 randomized cases** (`blood test --seeds 50`) covering geometric monotonicity, Monro-Kellie skull confinement, Langfitt convexity, and perioperative phase conservation with zero external frameworks.
5. **Layout-Aware Linter (`lint[large_copy_struct]`)** computed exact struct sizes and steered all 5 stages toward affine borrow-by-default structs with zero findings.
6. **Branchy Multi-Phase Physics Advantage:** On tight floating-point state machines (Stages 4–5), Blood's static AOT LLVM codegen pulled away dramatically from V8 JIT (`5.38×` in WASM32, `8.64×` Native — **`4.84M` perioperative timelines/sec**).

## Real Friction Documented Upstream

1. **Missing `--emit-dts` for `wasm32 cdylib`** (`#14602`): Writing and maintaining TypeScript FFI declarations for exported WASM functions is manual today.
2. **Missing LLVM toolchain preflight (`blood doctor`)** (`#14603`): Fresh Linux hosts without `clang`/`lld` fail late during link instead of diagnosing upfront.
3. **No `wasm32` SIMD (`std.simd`) yet & `BigInt`-sensitive `i64` FFI:** Crossing JS↔WASM cleanly requires `i32` length parameters rather than `i64` (`usize`/`u64`) to avoid JS `BigInt` coercion overhead; Stage 2's trilinear grid sampling would gain further from `v128` SIMD once available (`#5306`).
