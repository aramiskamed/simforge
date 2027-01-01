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
      className="relative z-40 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-b border-slate-800/90 bg-slate-950/95 px-2.5 py-1 text-[9.5px] leading-tight text-slate-300 backdrop-blur-md sm:px-4 sm:py-1.5 sm:text-[11px]"
    >
      <div className="flex items-center gap-1.5 font-medium text-amber-200/90 sm:gap-2">
        <ShieldAlert
          className="h-3 w-3 shrink-0 text-amber-400 sm:h-3.5 sm:w-3.5"
          aria-hidden="true"
        />
        <span>{VERBATIM_DISCLAIMER}</span>
      </div>
      <div className="hidden items-center gap-1.5 text-cyan-300/85 md:flex">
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
