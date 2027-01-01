import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SimForge: Neuro-Corridor — Stochastic Robotics Trajectory Sandbox",
  description:
    "Pre-clinical 3D stochastic trajectory optimization sandbox using Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas).",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased bg-[#050914] text-slate-100">
        {children}
      </body>
    </html>
  );
}
