import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SimForge: Neuro-Corridor — Stochastic Robotics Trajectory Sandbox",
  description:
    "Pre-clinical 3D stochastic neuro-corridor trajectory optimization sandbox powered by analytical Signed Distance Fields, Monte Carlo simulation, and Gemini Vision + Tool Calling on Synthetic Parametric Anatomical Phantoms (MNI-Inspired Research Atlas).",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="h-screen w-screen overflow-hidden bg-[#050914] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
