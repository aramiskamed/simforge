import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SimForge: Neuro-Corridor — Stochastic Robotics Trajectory Sandbox",
  description:
    "Pre-clinical 3D stochastic neuro-corridor trajectory optimization sandbox powered by analytical Signed Distance Fields, MNI152 anatomy, Monro-Kellie Ghost Physics, and Gemini 3.5 Flash Vision + Tool Calling on Synthetic Parametric Anatomical Phantoms.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#050914",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-[100dvh] bg-[#050914] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
