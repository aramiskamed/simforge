import {
  COMPLIANCE_DISCLAIMER,
  PHANTOMS,
  RESEARCH_ATLAS_LABEL,
} from "@simforge/sim-core-ts";

export default function HomePage() {
  return (
    <main className="min-h-screen flex flex-col bg-[#050914] text-slate-100">
      <header className="w-full border-b border-slate-800/80 bg-slate-950/80 px-4 py-2 text-center text-xs text-slate-300">
        {COMPLIANCE_DISCLAIMER}
      </header>
      <section className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <p className="text-xs uppercase tracking-widest text-cyan-400">
          {RESEARCH_ATLAS_LABEL}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
          SimForge: Neuro-Corridor
        </h1>
        <p className="mt-3 max-w-xl text-sm text-slate-400">
          Milestone M1 scaffold ready with {PHANTOMS.length} calibrated synthetic
          phantoms and deterministic Monte Carlo SDF simulation engine.
        </p>
      </section>
    </main>
  );
}
