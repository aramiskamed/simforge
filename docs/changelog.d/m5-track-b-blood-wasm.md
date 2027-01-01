# Milestone M5 — Track B: Blood Language Parallel Engine & TS vs. Blood Benchmark

## Summary
Implemented **Track B (`packages/sim-blood`)** in **Blood `0.0.30`** (`#b47e811c`), matching the exact mathematical contract of `@simforge/sim-core-ts` across all 3 synthetic anatomical phantoms (`phantom-sylvian`, `phantom-skullbase`, `phantom-ventricular`). Verified 100% collision probability parity, zero lint findings, 10/10 unit & `std.Tape` property tests (plus 50-seed property sweep = 200 randomized cases), compiled both a **30.2 KiB freestanding `wasm32-unknown-unknown` cdylib** (zero host imports) and a **199.6 KiB native x86_64 ELF binary**, and ran a reproducible head-to-head benchmark against TypeScript V8.

## Key Deliverables
- **Blood Package (`packages/sim-blood/`)**:
  - `package.blood`: Standalone package manifest (`name: "sim_blood"`, `entry: "sim_blood.main"`, `ffi: Ffi { symbols: ["sim_blood_*"] }`).
  - `types.blood`: Compile-time `where` refinement types (`PositiveMm`, `NonNegativeMm`, `PolarAngleDeg`, `SampleCount`, `RayStepCount`), `@derive(std.SoA)` on `AvoidancePrimitive` (eliminating 50 lines of manual typed-array SoA packing), and typed effect `service CorridorAudit` (`CorridorAudit.Null`, `CorridorAudit.Stdio`).
  - `sdf.blood`: Analytical `sd_sphere`, `sd_capsule`, `distance_vec3` (with `ensures { r => r >= 0.0 }`), `spherical_to_entry_point`, `entry_point_to_spherical`, and `evaluate_deterministic_corridor`.
  - `phantoms.blood`: Exact geometric definitions for `phantom-sylvian`, `phantom-skullbase`, and `phantom-ventricular` packed into `AvoidancePrimitive.SoA`.
  - `monte_carlo.blood`: Bit-exact Mulberry32 (`@overflow(wrap)`) + Box-Muller Gaussian PRNG and pure, zero-effect hot loop reading compiler-generated `AvoidancePrimitive.SoA.View` slices.
  - `wasm_api.blood`: Freestanding C-ABI WebAssembly exports (`sim_blood_run_sylvian`, `sim_blood_run_phantom`, `sim_blood_wasm_root`).
  - `main.blood`: Native x86_64 benchmark CLI serializing results via `@derive(std.Json)`.
  - `sim_tests.blood`: Parity tests across all 3 phantoms, refinement/SoA/effect tests, and 4 `std.Tape` property-based tests (sphere Lipschitz-1, capsule endpoint symmetry & degeneracy, spherical round-trip, safety-margin monotonicity).
- **Build & Benchmark Harness (`packages/sim-blood/scripts/`)**:
  - `build.sh`: Runs `blood check --all-errors`, `blood lint`, native `--release --lto full`, and `wasm32-unknown-unknown --release --lto full --emit cdylib`.
  - `benchmark.mjs` & `benchmark-results.json`: Side-by-side reproducible comparison of `@simforge/sim-core-ts`, `sim-blood` WASM32, and `sim-blood` Native on 10,000 and 100,000 samples with strict automated parity assertions.
  - `README.md`: Architecture comparison, parity ledger, benchmark tables, and authentic pre-alpha lessons.

## Verification & Benchmarks (`node v24.22.3`, `blood 0.0.30`)
- **Compiler & Linter**: `blood check --all-errors` (`FAIL -> PASS` Boss Fight recorded via `aralab-chronicle gate-wrap` after resolving `unhandled_failure` on `IoError`), `blood lint` (`0 lint findings` after addressing `large_copy_struct` & `unwired_export`).
- **Tests**: `blood test` **10/10 passed**; `blood test --seeds 50` **200/200 randomized `std.Tape` property cases passed**.
- **Artifact Sizes (`--release --lto full`)**:
  - `dist/sim_blood.wasm`: **30,898 B raw** (**12,761 B gzipped**), **0 host imports**, **0 `unsafe` blocks**.
  - `dist/sim-blood-native`: **204,408 B** standalone ELF x86_64 binary.
- **Exact Collision Parity (`seed = 42`, `10,000` samples, `maxAbsDiff = 0`)**:
  - `phantom-sylvian` naive: `0.3944` (`P95 = -2.445 mm`, det `+3.144 mm`, `brain_shift`) | safe: `0.0000`.
  - `phantom-skullbase` naive: `0.4420` (`P95 = -2.741 mm`, det `+3.151 mm`, `brain_shift`) | safe: `0.0002`.
  - `phantom-ventricular` naive: `0.4526` (`P95 = -2.759 mm`, det `+2.993 mm`, `brain_shift`) | safe: `0.0010`.
- **Head-to-Head Latency (`phantom-sylvian` naive)**:
  - **10,000 samples (median of 7)**: TS `14.664 ms` (M1 baseline `14.02 ms`) vs. Blood WASM **`12.229 ms` (1.20×)** vs. Blood Native **`7.990 ms` (1.84×, 1.25M samples/s)**.
  - **100,000 samples (median of 3)**: TS `136.187 ms` (M1 baseline `183.27 ms`) vs. Blood WASM **`104.981 ms` (1.30× vs live TS / 1.75× vs M1)** vs. Blood Native **`81.645 ms` (1.67× vs live TS / 2.25× vs M1, 1.22M samples/s)**.
