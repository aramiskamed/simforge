"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Brain,
  CheckCircle2,
  Cpu,
  ExternalLink,
  EyeOff,
  Ghost,
  Layers,
  LockOpen,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";

interface ShowcaseSlide {
  id: string;
  tab: string;
  stageLabel: string;
  title: string;
  metricBadge: string;
  summary: string;
  image: string;
  accent: string;
}

const SHOWCASE_SLIDES: readonly [ShowcaseSlide, ...ShowcaseSlide[]] = [
  {
    id: "gemini",
    tab: "gemini",
    stageLabel: "Stage 1 · Gemini 3.5 Flash Closed Loop",
    title: "Vision + Function Calling Collapses Risk from 39.4% to 0.0%",
    metricBadge: "39.4% → 0.0% Risk · P95 +5.5–6.1 mm",
    summary:
      "Gemini 3.5 Flash compiles natural-language constraints, visually inspects the live 3D WebGL red collision cloud, proposes 4 clamped spherical corridors verified by a 10,000-ray Web Worker, and adversarially red-teams its own winner.",
    image: "/showcase/gemini_live_optimized_prod.png",
    accent: "text-violet-300 border-violet-500/40 bg-violet-500/10",
  },
  {
    id: "anatomy",
    tab: "anatomy",
    stageLabel: "Stage 2 · Real MNI152 PBR Atlas",
    title: "16-Layer MNI152 Anatomy (154,630 Tris) + Hybrid 3D SDF Grid",
    metricBadge: "2.75 MB GLB · 67×65×77 SDF · 60fps",
    summary:
      "Fused from FreeSurfer fsaverage5 pial sulci, ICBM152 2009c, and AAL3v2 subcortical structures, paired with a 3-channel Euclidean 3D SDF grid and 226 neurovascular capsule segments with live 3-axis clipping planes.",
    image: "/showcase/stage2_opaque_cortex.png",
    accent: "text-rose-300 border-rose-500/40 bg-rose-500/10",
  },
  {
    id: "biomech",
    tab: "biomech",
    stageLabel: "Stage 3 · Monro-Kellie Ghost Physics",
    title: "Visually Strip the Skull While Keeping Rigid Mechanical Walls",
    metricBadge: "2.41× Sag Proof · 4.12 → 9.94 mm",
    summary:
      "A 36-node XPBD Monro-Kellie solver lets you hide bone, falx, and tentorium visually while toggling their mechanical confinement ON vs. OFF across 6 surgical head orientations.",
    image: "/showcase/stage3_ghost_skull_parkbench.png",
    accent: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  },
  {
    id: "pathology",
    tab: "pathology",
    stageLabel: "Stage 4 · Pathologies & Langfitt Curve",
    title: "4 Classic Pathologies Coupled to Live ICP / CPP / CBF Homeostasis",
    metricBadge: "Chronic vs. Acute · Live Ventricular Dilation",
    summary:
      "Explore Tuberculum Sellae Meningioma, Intraventricular Tumor with live 3D hydrocephalus dilation, pulsing ACoA Aneurysm (Laplace wall stress), and Moyamoya (44 collaterals) on an interactive Langfitt curve.",
    image: "/showcase/stage4_tuberculum_meningioma.png",
    accent: "text-fuchsia-300 border-fuchsia-500/40 bg-fuchsia-500/10",
  },
  {
    id: "surgery",
    tab: "surgery",
    stageLabel: "Stage 5 · Craniotomies & 6-Phase Dynamics",
    title: "4 Classic Craniotomies Across Pre-Op, Intra-Op & Post-Op Recovery",
    metricBadge: "5.38× WASM / 8.64× Native in Blood v0.0.30",
    summary:
      "Step through lifted bone flaps, folded dural leaflets, CSF drainage, dual retractor blades, titanium aneurysm clipping / STA-MCA bypass, and post-op subdural pneumocephalus with JSON certificate export.",
    image: "/showcase/stage5_pterional_clip_acoma.png",
    accent: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  },
];

const BENCHMARK_ROWS = [
  {
    stage: "Stage 1",
    kernel: "Analytical 3D SDF Monte Carlo (10k rays × 25 steps)",
    ts: "13.84 ms",
    wasm: "10.61 ms (1.30×)",
    native: "8.29 ms (1.67×)",
    parity: "0 (exact)",
  },
  {
    stage: "Stage 2",
    kernel: "Hybrid MNI152 3D SDF Grid + 226-Seg Vascular Tree (10k)",
    ts: "50.70 ms",
    wasm: "33.19 ms (1.53×)",
    native: "31.49 ms (1.61×)",
    parity: "0 (exact)",
  },
  {
    stage: "Stage 3",
    kernel: "36-Node 20-Iter XPBD Monro-Kellie + Ghost Physics (1k)",
    ts: "4.81 ms",
    wasm: "3.94 ms (1.22×)",
    native: "3.29 ms (1.46×)",
    parity: "0 (1,260 vals)",
  },
  {
    stage: "Stage 4",
    kernel: "4-Pathology Homeostasis + 25-Pt Langfitt Curve (10k)",
    ts: "19.83 ms",
    wasm: "7.38 ms (2.69×)",
    native: "6.64 ms (2.99×)",
    parity: "2.84e-14",
  },
  {
    stage: "Stage 5",
    kernel: "4-Craniotomy 6-Phase Perioperative Timeline (10k)",
    ts: "17.85 ms",
    wasm: "3.32 ms (5.38×)",
    native: "2.07 ms (8.64×)",
    parity: "2.78e-17",
  },
];

export function LandingShowcase() {
  const [activeSlideId, setActiveSlideId] = useState<string>("gemini");
  const activeSlide =
    SHOWCASE_SLIDES.find((s) => s.id === activeSlideId) ?? SHOWCASE_SLIDES[0];

  return (
    <div className="relative min-h-[calc(100dvh-34px)] overflow-x-hidden bg-[#050914] text-slate-100">
      {/* Ambient technical background grid + subtle radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(circle at 18% 12%, rgba(56, 189, 248, 0.14), transparent 36%), radial-gradient(circle at 84% 18%, rgba(167, 139, 250, 0.12), transparent 38%), linear-gradient(rgba(148, 163, 184, 0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(148, 163, 184, 0.05) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 100% 100%, 44px 44px, 44px 44px",
        }}
      />

      {/* Top Navigation */}
      <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 ring-1 ring-cyan-400/40">
            <Cpu className="h-5 w-5 text-cyan-400" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-white">
              SimForge{" "}
              <span className="font-mono font-medium text-cyan-400">
                : Neuro-Corridor
              </span>
            </div>
            <div className="font-mono text-[10px] text-slate-400">
              Gemini API New Year Virtual Hackathon · Judge Preview
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] font-medium text-emerald-300 md:inline-flex">
            <LockOpen className="h-3 w-3" />
            Zero Login · Zero Paywall
          </span>
          <a
            href="https://github.com/aramiskamed/simforge"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white sm:inline-flex"
          >
            <span>GitHub</span>
            <ExternalLink className="h-3 w-3 opacity-70" />
          </a>
          <Link
            href="/sandbox"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-300 active:scale-95 sm:px-3.5"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Launch 3D</span>
          </Link>
        </div>
      </nav>

      {/* Main Content */}
      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-16 pt-4 sm:px-6 sm:pt-8">
        {/* HERO SECTION */}
        <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
          <div className="space-y-5 lg:col-span-6">
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-950/40 px-3 py-1 text-[11px] font-medium text-cyan-200">
              <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
              <span>Powered Live by Gemini 3.5 Flash Vision + Function Calling</span>
            </div>

            <h1 className="text-3xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl">
              When Straight Lines Lie.{" "}
              <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-300 bg-clip-text text-transparent">
                Close the Loop in 3D.
              </span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              A deterministic corridor showing{" "}
              <strong className="font-mono text-emerald-300">0.0%</strong>{" "}
              collision can hide{" "}
              <strong className="font-mono text-rose-300">39.4%–50.8%</strong>{" "}
              vascular risk under gravity brain shift and registration noise.{" "}
              <strong className="text-white">SimForge: Neuro-Corridor</strong>{" "}
              pairs a 60fps 16-layer MNI152 WebGL physics sandbox with live{" "}
              <strong className="text-violet-200">
                Gemini 3.5 Flash visual inspection
              </strong>
              , Monro-Kellie <em>Ghost Physics</em>, 4 pathologies, and 4
              craniotomies—cross-verified in TypeScript and a{" "}
              <strong className="font-mono text-cyan-300">90.6 KiB</strong>{" "}
              Blood <code className="text-cyan-300">v0.0.30</code> WASM kernel.
            </p>

            {/* Primary CTAs — Instant Zero-Login Judge Access */}
            <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center">
              <Link
                href="/sandbox"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-400 px-5 py-3 text-sm font-bold text-slate-950 shadow-xl shadow-cyan-500/25 transition hover:brightness-110 active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Enter Live 3D Sandbox</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/sandbox?tab=gemini"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-violet-400/40 bg-violet-500/15 px-4 py-3 text-sm font-semibold text-violet-100 backdrop-blur-sm transition hover:bg-violet-500/25 active:scale-[0.98]"
              >
                <Sparkles className="h-4 w-4 text-violet-300" />
                <span>Jump to Gemini Vision Loop</span>
              </Link>
            </div>

            {/* Key Judge Metrics Strip */}
            <div className="grid grid-cols-3 gap-2.5 pt-2">
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-3">
                <div className="font-mono text-lg font-bold text-emerald-300 sm:text-xl">
                  39.4→0%
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  Gemini 3.5 Vision Loop
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-3">
                <div className="font-mono text-lg font-bold text-amber-300 sm:text-xl">
                  2.41×
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  Ghost Physics Sag Proof
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-3">
                <div className="font-mono text-lg font-bold text-cyan-300 sm:text-xl">
                  8.64×
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  Blood Native (5.38× WASM)
                </div>
              </div>
            </div>
          </div>

          {/* Interactive 5-Stage Visual Preview Card */}
          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-950/85 shadow-2xl shadow-cyan-950/30 backdrop-blur-md">
              <div className="relative aspect-video w-full overflow-hidden border-b border-slate-800 bg-[#050914]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeSlide.image}
                  alt={activeSlide.title}
                  className="h-full w-full object-contain object-center transition-all duration-300"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950 via-slate-950/45 to-transparent" />
                <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold backdrop-blur-md ${activeSlide.accent}`}
                  >
                    {activeSlide.stageLabel}
                  </span>
                  <span className="rounded-full border border-slate-700/90 bg-slate-950/95 px-2.5 py-0.5 font-sans text-[11px] font-semibold tracking-tight text-slate-100 shadow-lg backdrop-blur-md">
                    {activeSlide.metricBadge}
                  </span>
                </div>
              </div>

              <div className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-white sm:text-base">
                      {activeSlide.title}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      {activeSlide.summary}
                    </p>
                  </div>
                </div>

                {/* Stage Selector Pills + Direct Tab Launch */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap gap-1">
                    {SHOWCASE_SLIDES.map((slide, idx) => {
                      const isActive = slide.id === activeSlide.id;
                      return (
                        <button
                          key={slide.id}
                          type="button"
                          onClick={() => setActiveSlideId(slide.id)}
                          className={`rounded-lg px-2.5 py-1 font-mono text-[10.5px] font-medium transition ${
                            isActive
                              ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50"
                              : "bg-slate-900/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                          }`}
                        >
                          S{idx + 1}
                        </button>
                      );
                    })}
                  </div>
                  <Link
                    href={`/sandbox?tab=${activeSlide.tab}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
                  >
                    <span>Open this module live</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 60-SECOND JUDGE EVALUATION GUIDE */}
        <section className="mt-14">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                Judge Fast-Track · Zero Login Required
              </div>
              <h2 className="mt-1 text-xl font-bold text-white sm:text-2xl">
                60-Second Interactive Walkthrough
              </h2>
            </div>
            <Link
              href="/sandbox"
              className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200"
            >
              <span>Start from Step 1</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Link
              href="/sandbox?tab=gemini"
              className="group rounded-2xl border border-slate-800/90 bg-slate-950/75 p-5 transition hover:border-violet-500/45 hover:bg-slate-900/80"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-lg bg-violet-500/15 p-2 text-violet-300 ring-1 ring-violet-500/30">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  01 · RUNTIME AI
                </span>
              </div>
              <h3 className="mt-3 text-sm font-bold text-white group-hover:text-violet-200">
                Run Live Gemini 3.5 Flash Vision Optimization
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Flip Deterministic (0.0%) → Stochastic (39.4% red cloud), click{" "}
                <strong className="text-slate-200">Compile Constraints</strong>{" "}
                and{" "}
                <strong className="text-slate-200">
                  Run Autonomous Optimization
                </strong>{" "}
                to watch Gemini visually steer the corridor to 0.0% risk, then
                trigger <strong className="text-slate-200">Red-Team</strong>.
              </p>
            </Link>

            <Link
              href="/sandbox?tab=biomech"
              className="group rounded-2xl border border-slate-800/90 bg-slate-950/75 p-5 transition hover:border-amber-500/45 hover:bg-slate-900/80"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-lg bg-amber-500/15 p-2 text-amber-300 ring-1 ring-amber-500/30">
                  <Ghost className="h-4 w-4" />
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  02 · GHOST PHYSICS
                </span>
              </div>
              <h3 className="mt-3 text-sm font-bold text-white group-hover:text-amber-200">
                Test Monro-Kellie Skull Stripping (2.41× Sag)
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Select <strong className="text-slate-200">Park-Bench</strong>{" "}
                tilt in Biomech. The skull stays hidden visually while its rigid
                boundary holds mean parenchymal sag to{" "}
                <strong className="font-mono text-amber-200">4.12 mm</strong>—toggle{" "}
                <strong className="text-slate-200">Skull Physics OFF</strong> to
                see unconstrained sag jump to{" "}
                <strong className="font-mono text-rose-300">9.94 mm</strong>.
              </p>
            </Link>

            <Link
              href="/sandbox?tab=surgery"
              className="group rounded-2xl border border-slate-800/90 bg-slate-950/75 p-5 transition hover:border-emerald-500/45 hover:bg-slate-900/80"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-lg bg-emerald-500/15 p-2 text-emerald-300 ring-1 ring-emerald-500/30">
                  <Scissors className="h-4 w-4" />
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  03 · PATHOLOGY & SURGERY
                </span>
              </div>
              <h3 className="mt-3 text-sm font-bold text-white group-hover:text-emerald-200">
                Gemini Stages 3–5 Copilot: Pathology, Ghost Physics & Surgery
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Click{" "}
                <strong className="text-slate-200">
                  Audit 3D Scene & Auto-Plan Approach
                </strong>{" "}
                in Pathology, Biomech, or Surgery: Gemini 3.5 Flash visually
                audits the 3D brain, selects the optimal craniotomy + CSF/retractor
                balance, restores Ghost Physics, and verifies Before/After metrics
                in the deterministic solver.
              </p>
            </Link>
          </div>
        </section>

        {/* DUAL-LANGUAGE BENCHMARK TABLE */}
        <section className="mt-14 rounded-2xl border border-slate-800/90 bg-slate-950/80 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                <Zap className="h-3.5 w-3.5" />
                <span>Dual-Language Verified Core · TypeScript + Blood v0.0.30</span>
              </div>
              <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                90.6 KiB Zero-Import WASM · Up to 5.38× WASM & 8.64× Native
              </h2>
            </div>
            <a
              href="https://github.com/anomalyco/blood/issues/14604"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 font-mono text-[11px] text-cyan-300 transition hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <span>Upstream Report #14604</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">Stage</th>
                  <th className="py-2 pr-3">Simulation Kernel</th>
                  <th className="py-2 pr-3 text-right">Node v24 TS</th>
                  <th className="py-2 pr-3 text-right">Blood WASM32</th>
                  <th className="py-2 pr-3 text-right">Blood Native</th>
                  <th className="py-2 text-right">Max Parity Diff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono text-[11px]">
                {BENCHMARK_ROWS.map((row) => (
                  <tr key={row.stage} className="hover:bg-slate-900/50">
                    <td className="py-2.5 pr-3 font-semibold text-cyan-300">
                      {row.stage}
                    </td>
                    <td className="py-2.5 pr-3 font-sans text-slate-300">
                      {row.kernel}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-slate-400">
                      {row.ts}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-emerald-300">
                      {row.wasm}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-amber-300">
                      {row.native}
                    </td>
                    <td className="py-2.5 text-right text-slate-400">
                      {row.parity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              41 TS + 16 API + 23 Blood tests (400 Tape cases)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-cyan-400" />
              0 host imports · 0 unsafe · 0 blood lint
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Brain className="h-3.5 w-3.5 text-fuchsia-400" />
              3 upstream Blood compiler issues filed (#14602–#14604)
            </span>
          </div>
        </section>

        {/* PRIVACY, QUOTA HYGIENE & COMPLIANCE FOOTER */}
        <footer className="mt-12 grid grid-cols-1 gap-4 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-5 text-xs text-slate-400 md:grid-cols-3">
          <div className="flex items-start gap-2.5">
            <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            <div>
              <div className="font-semibold text-slate-200">
                Unlisted Hackathon Preview (noindex)
              </div>
              <p className="mt-1 leading-relaxed">
                Search-engine indexing and crawler archiving are disabled via{" "}
                <code className="text-slate-300">robots.txt</code> and{" "}
                <code className="text-slate-300">X-Robots-Tag: noindex</code> to
                keep this demo focused on hackathon evaluation.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <Activity className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
            <div>
              <div className="font-semibold text-slate-200">
                Protected Runtime Gemini API
              </div>
              <p className="mt-1 leading-relaxed">
                Hosted <code className="text-slate-300">gemini-3.5-flash</code>{" "}
                routes enforce same-origin checks, per-IP rate limits, and a{" "}
                <code className="text-slate-300">500-call / 24h</code> hosted
                cap, with instant fallback to an optional session-only BYOK key
                inside the Gemini tab.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <div className="font-semibold text-slate-200">
                Pre-Clinical Synthetic Phantoms Only
              </div>
              <p className="mt-1 leading-relaxed">
                Zero patient data, zero DICOM/MRI uploads, and zero medical
                advice. Built strictly on open MNI152/FreeSurfer/AAL3 research
                geometry.
              </p>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
