"use client";

import { FlaskConical, ShieldAlert } from "lucide-react";

const VERBATIM_DISCLAIMER =
  "Research & Robotics Geometry Sandbox — Synthetic Phantoms Only. Not for Clinical Use or Medical Advice.";

const VERBATIM_ATLAS_LABEL =
  "Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas)";

export function ComplianceBanner() {
  return (
    <header
      role="banner"
      aria-label="Research sandbox compliance notice"
      className="relative z-40 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-800/90 bg-slate-950/95 px-4 py-1.5 text-[11px] leading-tight text-slate-300 backdrop-blur-md"
    >
      <div className="flex items-center gap-2 font-medium text-amber-200/90">
        <ShieldAlert
          className="h-3.5 w-3.5 shrink-0 text-amber-400"
          aria-hidden="true"
        />
        <span>{VERBATIM_DISCLAIMER}</span>
      </div>
      <div className="flex items-center gap-1.5 text-cyan-300/85">
        <FlaskConical
          className="h-3.5 w-3.5 shrink-0 text-cyan-400"
          aria-hidden="true"
        />
        <span className="font-mono text-[10px] tracking-wide">
          {VERBATIM_ATLAS_LABEL}
        </span>
      </div>
    </header>
  );
}
