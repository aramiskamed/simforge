import { ComplianceBanner } from "@/components/ComplianceBanner";
import { LandingShowcase } from "@/components/LandingShowcase";

export default function HomePage() {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#050914] text-slate-100">
      <div className="sticky top-0 z-50">
        <ComplianceBanner />
      </div>
      <LandingShowcase />
    </div>
  );
}
