import { Suspense } from "react";
import { ComplianceBanner } from "@/components/ComplianceBanner";
import { SimForgeWorkbench } from "@/components/SimForgeWorkbench";

export default function SandboxPage() {
  return (
    <main className="flex h-[100dvh] w-screen flex-col overflow-hidden overscroll-none bg-[#050914] text-slate-100">
      <ComplianceBanner />
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center bg-[#050914] font-mono text-xs text-cyan-300">
            Initializing 16-Layer MNI152 WebGL Sandbox…
          </div>
        }
      >
        <SimForgeWorkbench />
      </Suspense>
    </main>
  );
}
