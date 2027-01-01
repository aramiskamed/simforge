import { ComplianceBanner } from "@/components/ComplianceBanner";
import { SimForgeWorkbench } from "@/components/SimForgeWorkbench";

export default function HomePage() {
  return (
    <main className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#050914] text-slate-100">
      <ComplianceBanner />
      <SimForgeWorkbench />
    </main>
  );
}
