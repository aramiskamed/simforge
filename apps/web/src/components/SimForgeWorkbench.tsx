"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Brain,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Ghost,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Magnet,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import {
  BIOMECH_PHYS_ALL,
  BIOMECH_PHYS_CSF,
  BIOMECH_PHYS_DURA,
  BIOMECH_PHYS_NERVES,
  BIOMECH_PHYS_SKULL,
  BIOMECH_PHYS_VESSELS,
  COMPLIANCE_DISCLAIMER,
  PATHOLOGY_CATALOG,
  PATHOLOGY_LANGFITT_MAX_VOLUME_ML,
  PATHOLOGY_MAX_ICP_MMHG,
  PHANTOMS,
  RESEARCH_ATLAS_LABEL,
  SURGICAL_APPROACH_CATALOG,
  SURGICAL_HEAD_POSITIONS,
  getPathologyCatalogEntry,
  getPhantomById,
  solveCranialBiomechanics,
  solvePathologyHomeostasis,
  solveSurgeryTimeline,
  sphericalToEntryPoint,
  sweepSurgicalPositions,
  type CorridorRequest,
  type FailureFactor,
  type HomeostasisState,
  type MonteCarloResult,
  type PathologyHomeostasisResult,
  type PathologyId,
  type PerturbationParams,
  type PhantomId,
  type SafetyVerdict,
  type SphericalEntry,
  type StructureCategory,
  type SurgeryTimelineResult,
  type SurgicalApproachId,
  type SurgicalHeadPositionId,
  type Vec3,
} from "@simforge/sim-core-ts";
import type {
  CompactTelemetry,
  CompileConstraintsRequest,
  CompiledConstraintsResponse,
  OptimizeCorridorRequest,
  OptimizeCorridorResponse,
  PlanScenarioResponse,
  RedTeamRequest,
  RedTeamResponse,
  ToolCallTrace,
} from "@/lib/gemini-schemas";
import { runMonteCarloInWorker } from "@/lib/worker-client";
import {
  DEFAULT_ANATOMY_CONFIG,
  DEFAULT_CLIPPING_CONFIG,
  NeuroViewport3D,
  type AnatomyConfig,
  type CameraPreset,
  type MniAnatomyLayerVisibility,
  type NeuroViewport3DHandle,
  type SimulationMode,
} from "@/components/NeuroViewport3D";

type DrawerTab =
  | "physics"
  | "anatomy"
  | "biomech"
  | "pathology"
  | "surgery"
  | "gemini";
type ComparisonView = "naive" | "optimized";
type AnatomyPresetId =
  | "translucent-full"
  | "opaque-cortex"
  | "deep-neurovascular"
  | "mid-sagittal";

interface AnatomyPresetDef {
  id: AnatomyPresetId;
  label: string;
  subtitle: string;
  cortexOpacity: number;
  layers: MniAnatomyLayerVisibility;
}

const ANATOMY_PRESETS: AnatomyPresetDef[] = [
  {
    id: "translucent-full",
    label: "Translucent Full",
    subtitle: "36% cortex + 16-layer neurovascular & vault",
    cortexOpacity: 0.36,
    layers: {
      cortexLeft: true,
      cortexRight: true,
      cerebellum: true,
      brainstem: true,
      ventricles: true,
      thalamus: true,
      deepNuclei: true,
      tracts: true,
      arteries: true,
      veins: true,
      cranialNerves: true,
      duraFalxTentorium: true,
      csfCisterns: true,
      foramenMagnum: true,
      skullInner: true,
      skullOuter: false,
    },
  },
  {
    id: "opaque-cortex",
    label: "Opaque Cortex",
    subtitle: "100% solid gyri, sulci & Sylvian fissure",
    cortexOpacity: 1.0,
    layers: {
      cortexLeft: true,
      cortexRight: true,
      cerebellum: true,
      brainstem: true,
      ventricles: false,
      thalamus: false,
      deepNuclei: false,
      tracts: false,
      arteries: true,
      veins: true,
      cranialNerves: true,
      duraFalxTentorium: false,
      csfCisterns: false,
      foramenMagnum: true,
      skullInner: false,
      skullOuter: false,
    },
  },
  {
    id: "deep-neurovascular",
    label: "Deep Neurovascular",
    subtitle: "Cortex stripped — CoW, nerves, dura & cisterns",
    cortexOpacity: 0.0,
    layers: {
      cortexLeft: false,
      cortexRight: false,
      cerebellum: true,
      brainstem: true,
      ventricles: true,
      thalamus: true,
      deepNuclei: true,
      tracts: true,
      arteries: true,
      veins: true,
      cranialNerves: true,
      duraFalxTentorium: true,
      csfCisterns: true,
      foramenMagnum: true,
      skullInner: true,
      skullOuter: false,
    },
  },
  {
    id: "mid-sagittal",
    label: "Mid-Sagittal Cut",
    subtitle: "R stripped, L 92%, falx, ACA & brainstem",
    cortexOpacity: 0.92,
    layers: {
      cortexLeft: true,
      cortexRight: false,
      cerebellum: true,
      brainstem: true,
      ventricles: true,
      thalamus: true,
      deepNuclei: true,
      tracts: true,
      arteries: true,
      veins: true,
      cranialNerves: true,
      duraFalxTentorium: true,
      csfCisterns: true,
      foramenMagnum: true,
      skullInner: false,
      skullOuter: false,
    },
  },
];

const ANATOMY_LAYER_META: Array<{
  key: keyof MniAnatomyLayerVisibility;
  label: string;
  swatch: string;
  physicsBit?: number;
}> = [
  { key: "cortexLeft", label: "Left Cortex (fsavg5)", swatch: "#d89a94" },
  { key: "cortexRight", label: "Right Cortex (fsavg5)", swatch: "#d89a94" },
  { key: "cerebellum", label: "Cerebellum", swatch: "#c89690" },
  { key: "brainstem", label: "Brainstem", swatch: "#d6b49c" },
  { key: "ventricles", label: "Ventricles (CSF)", swatch: "#38bdf8" },
  { key: "thalamus", label: "Thalamus", swatch: "#a78bfa" },
  { key: "deepNuclei", label: "Deep Nuclei (Striatum)", swatch: "#818cf8" },
  { key: "tracts", label: "White Matter Tracts", swatch: "#f59e0b" },
  {
    key: "arteries",
    label: "Arterial Tree (CoW)",
    swatch: "#e11d48",
    physicsBit: BIOMECH_PHYS_VESSELS,
  },
  {
    key: "veins",
    label: "Venous Sinuses",
    swatch: "#2563eb",
    physicsBit: BIOMECH_PHYS_VESSELS,
  },
  {
    key: "duraFalxTentorium",
    label: "Falx & Tentorium",
    swatch: "#d8dee9",
    physicsBit: BIOMECH_PHYS_DURA,
  },
  {
    key: "csfCisterns",
    label: "Basal CSF Cisterns",
    swatch: "#22d3ee",
    physicsBit: BIOMECH_PHYS_CSF,
  },
  {
    key: "cranialNerves",
    label: "Cranial Nerves",
    swatch: "#fde047",
    physicsBit: BIOMECH_PHYS_NERVES,
  },
  { key: "foramenMagnum", label: "Foramen Magnum", swatch: "#e2ddd0" },
  {
    key: "skullInner",
    label: "Inner Skull Vault",
    swatch: "#cbd5e1",
    physicsBit: BIOMECH_PHYS_SKULL,
  },
  { key: "skullOuter", label: "Outer Skull Contour", swatch: "#94a3b8" },
];

const SHORT_POSITION_LABELS: Record<SurgicalHeadPositionId, string> = {
  supine: "Supine",
  sitting: "Sitting",
  prone: "Prone",
  "lateral-right-down": "Right Lateral",
  "lateral-left-down": "Left Lateral",
  "park-bench-3quarter": "Park-Bench 3/4",
};

interface GhostPhysicsDomainSpec {
  id: string;
  label: string;
  swatch: string;
  physicsBit: number;
  layerKeys: Array<keyof MniAnatomyLayerVisibility>;
}

const GHOST_PHYSICS_DOMAINS: GhostPhysicsDomainSpec[] = [
  {
    id: "skull",
    label: "Skull Vault (Monro-Kellie)",
    swatch: "#cbd5e1",
    physicsBit: BIOMECH_PHYS_SKULL,
    layerKeys: ["skullInner"],
  },
  {
    id: "dura",
    label: "Falx & Tentorium (Dura)",
    swatch: "#d8dee9",
    physicsBit: BIOMECH_PHYS_DURA,
    layerKeys: ["duraFalxTentorium"],
  },
  {
    id: "csf",
    label: "CSF Buoyancy & Cisterns",
    swatch: "#22d3ee",
    physicsBit: BIOMECH_PHYS_CSF,
    layerKeys: ["csfCisterns"],
  },
  {
    id: "vessels",
    label: "Vascular Tree & Sinuses",
    swatch: "#e11d48",
    physicsBit: BIOMECH_PHYS_VESSELS,
    layerKeys: ["arteries", "veins"],
  },
  {
    id: "nerves",
    label: "Cranial Nerves (II–VIII)",
    swatch: "#fde047",
    physicsBit: BIOMECH_PHYS_NERVES,
    layerKeys: ["cranialNerves"],
  },
];

function biomechRiskTone(pct: number): {
  text: string;
  bar: string;
} {
  if (pct < 25) {
    return { text: "text-emerald-300", bar: "bg-emerald-500" };
  }
  if (pct < 60) {
    return { text: "text-amber-300", bar: "bg-amber-400" };
  }
  return { text: "text-rose-300", bar: "bg-rose-500" };
}

const PATHOLOGY_SELECTOR_CARDS: Array<{
  id: PathologyId;
  label: string;
  subtitle: string;
  accent: string;
}> = [
  {
    id: "none",
    label: "Healthy (None)",
    subtitle: "Normotensive baseline vault",
    accent: "#10b981",
  },
  {
    id: "tuberculum_meningioma",
    label: "Tuberculum Meningioma",
    subtitle: "Suprasellar mass + dural tail",
    accent: "#d946ef",
  },
  {
    id: "intraventricular_tumor",
    label: "Intraventricular Tumor",
    subtitle: "Monro obstruction + hydrocephalus",
    accent: "#a855f7",
  },
  {
    id: "acoma_aneurysm",
    label: "AComA Aneurysm",
    subtitle: "Saccular dome + Laplace stress",
    accent: "#f43f5e",
  },
  {
    id: "moyamoya_vasculopathy",
    label: "Moyamoya",
    subtitle: "ICA stenosis + collateral puff",
    accent: "#fb923c",
  },
];

function homeostasisTone(state: HomeostasisState): {
  pill: string;
  dot: string;
  stroke: string;
  text: string;
} {
  if (state === "COMPENSATED") {
    return {
      pill: "border-emerald-500/45 bg-emerald-500/15 text-emerald-300",
      dot: "#34d399",
      stroke: "#10b981",
      text: "text-emerald-300",
    };
  }
  if (state === "BORDERLINE") {
    return {
      pill: "border-amber-500/45 bg-amber-500/15 text-amber-300",
      dot: "#fbbf24",
      stroke: "#f59e0b",
      text: "text-amber-300",
    };
  }
  return {
    pill: "border-rose-500/45 bg-rose-500/15 text-rose-300",
    dot: "#fb7185",
    stroke: "#f43f5e",
    text: "text-rose-300",
  };
}

function buildHomeostasisSummary(r: PathologyHomeostasisResult): string {
  if (r.pathologyId === "none") {
    return "Normotensive intracranial vault in baseline Monro-Kellie equilibrium (ICP 10.0 mmHg, 100% compliance & cerebrovascular reserve). Select a pathology to observe Langfitt compliance loading and 3D anatomical distortion.";
  }
  const statePhrase =
    r.homeostasisState === "COMPENSATED"
      ? `Compensated equilibrium on the flat compliance limb (ICP ${r.equilibriumIcpMmHg.toFixed(1)} mmHg, ${r.complianceReservePct.toFixed(0)}% reserve).`
      : r.homeostasisState === "BORDERLINE"
        ? `Borderline compliance near the Langfitt knee (ICP ${r.equilibriumIcpMmHg.toFixed(1)} mmHg, ${r.uncompensatedVolumeMl.toFixed(1)} mL uncompensated load).`
        : `Decompensating on the steep exponential limb (ICP ${r.equilibriumIcpMmHg.toFixed(1)} mmHg, CPP ${r.cppMmHg.toFixed(0)} mmHg, ${r.complianceReservePct.toFixed(0)}% reserve).`;

  switch (r.pathologyId) {
    case "tuberculum_meningioma":
      return `${statePhrase} Extra-axial suprasellar mass (${r.lesionVolumeMl.toFixed(1)} mL) elevates the optic chiasm by ${r.opticChiasmElevationMm.toFixed(1)} mm and drapes the ACA A1/AComA by ${r.vascularDisplacementMm.toFixed(1)} mm.`;
    case "intraventricular_tumor":
      return `${statePhrase} Foramen of Monro obstruction (${r.monroObstructionPct.toFixed(0)}%) reduces CSF buffering capacity to ${r.capCsfMl.toFixed(1)} mL and dilates the lateral ventricles to ${r.ventricularScaleFactor.toFixed(2)}× baseline.`;
    case "acoma_aneurysm":
      return `${statePhrase} ${r.aneurysmDomeDiameterMm.toFixed(1)} mm saccular dome (AR ${r.aneurysmAspectRatio.toFixed(2)}) sustains ${r.aneurysmWallStressKpa.toFixed(0)} kPa transmural Laplace wall stress at MAP ${r.params.meanArterialPressureMmHg.toFixed(0)} mmHg.`;
    case "moyamoya_vasculopathy":
      return `${statePhrase} ${r.stenosisPct.toFixed(0)}% distal ICA stenosis cuts Poiseuille conductance to ${(r.poiseuilleConductance * 100).toFixed(1)}%, driving ${r.collateralRecruitmentPct.toFixed(0)}% lenticulostriate recruitment with ${r.cerebrovascularReservePct.toFixed(0)}% CVR.`;
    default:
      return statePhrase;
  }
}

function LangfittCurveSvg({
  result,
}: {
  result: PathologyHomeostasisResult;
}) {
  const W = 280;
  const H = 128;
  const padL = 30;
  const padR = 10;
  const padT = 10;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxV = PATHOLOGY_LANGFITT_MAX_VOLUME_ML; // 60 mL
  const maxIcp = PATHOLOGY_MAX_ICP_MMHG; // 85 mmHg

  const xOf = (v: number) => padL + (clamp(v, 0, maxV) / maxV) * plotW;
  const yOf = (icp: number) =>
    padT + plotH - (clamp(icp, 0, maxIcp) / maxIcp) * plotH;

  const pathD = useMemo(() => {
    return result.langfittCurve
      .map((pt, idx) => {
        const x = xOf(pt.addedVolumeMl).toFixed(1);
        const y = yOf(pt.icpMmHg).toFixed(1);
        return `${idx === 0 ? "M" : "L"} ${x} ${y}`;
      })
      .join(" ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.langfittCurve]);

  const opV = clamp(result.totalVolumeLoadMl, 0, maxV);
  const opIcp = clamp(result.equilibriumIcpMmHg, 0, maxIcp);
  const opX = xOf(opV);
  const opY = yOf(opIcp);
  const tone = homeostasisTone(result.homeostasisState);

  const y10 = yOf(10);
  const y18 = yOf(18);
  const y20 = yOf(20);
  const y26 = yOf(26);
  const yTop = yOf(maxIcp);

  const labelFlipLeft = opX > padL + plotW * 0.56;
  const labelFlipDown = opY < padT + 22;
  const labelX = labelFlipLeft ? opX - 6 : opX + 6;
  const labelY = labelFlipDown ? opY + 12 : opY - 7;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full overflow-visible rounded-lg border border-slate-800/90 bg-slate-950/85"
      role="img"
      aria-label="Langfitt Intracranial Pressure-Volume Compliance Curve"
    >
      {/* Shaded clinical homeostasis bands: green (10-18), amber (18-26), rose (>26) */}
      <rect
        x={padL}
        y={yTop}
        width={plotW}
        height={Math.max(0, y26 - yTop)}
        fill="#f43f5e"
        fillOpacity={0.11}
      />
      <rect
        x={padL}
        y={y26}
        width={plotW}
        height={Math.max(0, y18 - y26)}
        fill="#f59e0b"
        fillOpacity={0.12}
      />
      <rect
        x={padL}
        y={y18}
        width={plotW}
        height={Math.max(0, y10 - y18)}
        fill="#10b981"
        fillOpacity={0.13}
      />

      {/* Subtle vertical gridlines at 20 mL & 40 mL */}
      {[20, 40].map((vTick) => (
        <line
          key={vTick}
          x1={xOf(vTick)}
          y1={padT}
          x2={xOf(vTick)}
          y2={padT + plotH}
          stroke="#1e293b"
          strokeWidth={0.75}
        />
      ))}

      {/* Dashed horizontal 20 mmHg clinical intracranial hypertension threshold */}
      <line
        x1={padL}
        y1={y20}
        x2={padL + plotW}
        y2={y20}
        stroke="#fbbf24"
        strokeWidth={0.9}
        strokeDasharray="3 2.5"
        strokeOpacity={0.8}
      />
      <text
        x={padL + plotW - 2}
        y={y20 - 2.5}
        textAnchor="end"
        fill="#fcd34d"
        fontSize={7}
        fontFamily="monospace"
      >
        20 mmHg
      </text>

      {/* Plot axes */}
      <line
        x1={padL}
        y1={padT}
        x2={padL}
        y2={padT + plotH}
        stroke="#475569"
        strokeWidth={1}
      />
      <line
        x1={padL}
        y1={padT + plotH}
        x2={padL + plotW}
        y2={padT + plotH}
        stroke="#475569"
        strokeWidth={1}
      />

      {/* Y-axis ticks (10, 40, 85 mmHg) */}
      {[10, 40, 80].map((icpTick) => (
        <text
          key={icpTick}
          x={padL - 4}
          y={yOf(icpTick) + 2.5}
          textAnchor="end"
          fill="#94a3b8"
          fontSize={7.5}
          fontFamily="monospace"
        >
          {icpTick}
        </text>
      ))}
      <text
        x={4}
        y={padT + 6}
        fill="#64748b"
        fontSize={6.5}
        fontFamily="monospace"
      >
        ICP
      </text>

      {/* X-axis ticks (0, 30, 60 mL) */}
      {[0, 30, 60].map((vTick) => (
        <text
          key={vTick}
          x={xOf(vTick)}
          y={H - 5}
          textAnchor={vTick === 0 ? "start" : vTick === 60 ? "end" : "middle"}
          fill="#94a3b8"
          fontSize={7.5}
          fontFamily="monospace"
        >
          {vTick === 60 ? "60 mL" : vTick}
        </text>
      ))}
      <text
        x={padL + plotW * 0.5}
        y={H - 5}
        textAnchor="middle"
        fill="#64748b"
        fontSize={7}
        fontFamily="monospace"
        dx={-32}
      >
        ΔV Load
      </text>

      {/* Smooth 25-point Langfitt Pressure-Volume Compliance Curve */}
      <path
        d={pathD}
        fill="none"
        stroke="#38bdf8"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Operating point crosshair lines */}
      <line
        x1={opX}
        y1={opY}
        x2={opX}
        y2={padT + plotH}
        stroke={tone.dot}
        strokeWidth={0.9}
        strokeDasharray="2 2"
        strokeOpacity={0.75}
      />
      <line
        x1={padL}
        y1={opY}
        x2={opX}
        y2={opY}
        stroke={tone.dot}
        strokeWidth={0.9}
        strokeDasharray="2 2"
        strokeOpacity={0.75}
      />

      {/* Live glowing operating point */}
      <circle
        cx={opX}
        cy={opY}
        r={6.5}
        fill={tone.dot}
        fillOpacity={0.22}
      />
      <circle
        cx={opX}
        cy={opY}
        r={3.4}
        fill={tone.dot}
        stroke="#020617"
        strokeWidth={1.2}
      />

      {/* Crisp ΔV / ICP operating label */}
      <text
        x={labelX}
        y={labelY}
        textAnchor={labelFlipLeft ? "end" : "start"}
        fill="#f8fafc"
        fontSize={7.8}
        fontWeight="bold"
        fontFamily="monospace"
      >
        {result.totalVolumeLoadMl.toFixed(1)}mL /{" "}
        {result.equilibriumIcpMmHg.toFixed(1)}
      </text>
    </svg>
  );
}

const SURGERY_APPROACH_CARD_LABELS: Record<SurgicalApproachId, string> = {
  pterional: "Pterional",
  supraorbital_keyhole: "Keyhole",
  interhemispheric: "Interhemispheric",
  suboccipital: "Suboccipital",
};

const SURGERY_PHASE_SHORT_LABELS = [
  "Pre-Op",
  "Cranio",
  "Durotomy",
  "Corridor",
  "Interv.",
  "Post-Op",
] as const;

const SURGERY_CHART_X_LABELS = [
  "Pre",
  "Cran",
  "Duro",
  "Corr",
  "Intv",
  "Post",
] as const;

function safetyVerdictTone(verdict: SafetyVerdict): {
  pill: string;
  text: string;
  scoreBg: string;
} {
  if (verdict === "OPTIMAL") {
    return {
      pill: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
      text: "text-emerald-300",
      scoreBg: "bg-emerald-500/20 text-emerald-200",
    };
  }
  if (verdict === "CAUTION") {
    return {
      pill: "border-amber-500/50 bg-amber-500/15 text-amber-300",
      text: "text-amber-300",
      scoreBg: "bg-amber-500/20 text-amber-200",
    };
  }
  return {
    pill: "border-rose-500/50 bg-rose-500/15 text-rose-300",
    text: "text-rose-300",
    scoreBg: "bg-rose-500/20 text-rose-200",
  };
}

function euclideanDist3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function PerioperativeTrajectorySvg({
  timeline,
  activePhaseIndex,
  onSelectPhase,
}: {
  timeline: SurgeryTimelineResult;
  activePhaseIndex: number;
  onSelectPhase: (index: number) => void;
}) {
  const W = 280;
  const H = 118;
  const padL = 24;
  const padR = 14;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const phases = timeline.phases;
  const maxIcp = Math.max(
    35,
    Math.ceil(Math.max(...phases.map((p) => p.icpMmHg)) / 5) * 5,
  );
  const maxShift = 18;

  const xOf = (idx: number) => padL + (idx / 5) * plotW;
  const yNorm = (norm01: number) =>
    padT + plotH - clamp(norm01, 0, 1) * plotH;

  const icpPoints = phases
    .map((p, i) => `${xOf(i).toFixed(1)},${yNorm(p.icpMmHg / maxIcp).toFixed(1)}`)
    .join(" ");
  const shiftPoints = phases
    .map(
      (p, i) =>
        `${xOf(i).toFixed(1)},${yNorm(p.brainShiftNavDriftMm / maxShift).toFixed(1)}`,
    )
    .join(" ");
  const compPoints = phases
    .map(
      (p, i) =>
        `${xOf(i).toFixed(1)},${yNorm(p.complianceReservePct / 100).toFixed(1)}`,
    )
    .join(" ");

  const activeIdx = clamp(Math.round(activePhaseIndex), 0, 5);
  const activePhase = phases[activeIdx]!;
  const activeX = xOf(activeIdx);
  const colW = plotW / 5;
  const activeIcpY = yNorm(activePhase.icpMmHg / maxIcp);
  const activeShiftY = yNorm(activePhase.brainShiftNavDriftMm / maxShift);
  const activeCompY = yNorm(activePhase.complianceReservePct / 100);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full overflow-visible rounded-lg border border-slate-800/90 bg-slate-950/85"
      role="img"
      aria-label="6-Phase Perioperative ICP, Brain Shift, and Compliance Trajectory Chart"
    >
      {/* Horizontal subtle guide gridlines */}
      {[0.25, 0.5, 0.75, 1].map((frac) => (
        <line
          key={frac}
          x1={padL}
          y1={yNorm(frac)}
          x2={padL + plotW}
          y2={yNorm(frac)}
          stroke="#1e293b"
          strokeWidth={0.75}
        />
      ))}

      {/* Vertical active phase highlight band + guide line */}
      <rect
        x={Math.max(padL - 8, activeX - colW * 0.34)}
        y={padT - 3}
        width={colW * 0.68}
        height={plotH + 5}
        rx={4}
        fill="#38bdf8"
        fillOpacity={0.13}
      />
      <line
        x1={activeX}
        y1={padT - 3}
        x2={activeX}
        y2={padT + plotH}
        stroke="#38bdf8"
        strokeWidth={1}
        strokeDasharray="2.5 2"
        strokeOpacity={0.75}
      />

      {/* Axes */}
      <line
        x1={padL}
        y1={padT}
        x2={padL}
        y2={padT + plotH}
        stroke="#475569"
        strokeWidth={1}
      />
      <line
        x1={padL}
        y1={padT + plotH}
        x2={padL + plotW}
        y2={padT + plotH}
        stroke="#475569"
        strokeWidth={1}
      />

      {/* Normalized Y-axis labels */}
      {[0, 50, 100].map((pct) => (
        <text
          key={pct}
          x={padL - 4}
          y={yNorm(pct / 100) + 2.5}
          textAnchor="end"
          fill="#64748b"
          fontSize={6.8}
          fontFamily="monospace"
        >
          {pct}
        </text>
      ))}

      {/* Compliance Reserve Polyline (Emerald #34d399) */}
      <polyline
        points={compPoints}
        fill="none"
        stroke="#34d399"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Nav Drift / Brain Shift Polyline (Cyan #38bdf8) */}
      <polyline
        points={shiftPoints}
        fill="none"
        stroke="#38bdf8"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* ICP Polyline (Rose #fb7185) */}
      <polyline
        points={icpPoints}
        fill="none"
        stroke="#fb7185"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Subtle vertex dots across all 6 phases */}
      {phases.map((p, i) => {
        const cx = xOf(i);
        const isCurrent = i === activeIdx;
        return (
          <g
            key={p.phaseId}
            className="cursor-pointer"
            onClick={() => onSelectPhase(i)}
          >
            {/* Invisible hit column for easy phase scrubbing */}
            <rect
              x={cx - colW * 0.45}
              y={padT - 4}
              width={colW * 0.9}
              height={plotH + padB}
              fill="transparent"
            />
            <circle
              cx={cx}
              cy={yNorm(p.complianceReservePct / 100)}
              r={isCurrent ? 3.2 : 1.7}
              fill="#34d399"
              stroke={isCurrent ? "#020617" : "none"}
              strokeWidth={1}
            />
            <circle
              cx={cx}
              cy={yNorm(p.brainShiftNavDriftMm / maxShift)}
              r={isCurrent ? 3.2 : 1.7}
              fill="#38bdf8"
              stroke={isCurrent ? "#020617" : "none"}
              strokeWidth={1}
            />
            <circle
              cx={cx}
              cy={yNorm(p.icpMmHg / maxIcp)}
              r={isCurrent ? 3.5 : 1.8}
              fill="#fb7185"
              stroke={isCurrent ? "#020617" : "none"}
              strokeWidth={1}
            />
            <text
              x={cx}
              y={H - 6}
              textAnchor="middle"
              fill={isCurrent ? "#e2e8f0" : "#64748b"}
              fontWeight={isCurrent ? "bold" : "normal"}
              fontSize={7.2}
              fontFamily="monospace"
            >
              {SURGERY_CHART_X_LABELS[i]}
            </text>
          </g>
        );
      })}

      {/* Outer glow rings on active phase dots */}
      <circle
        cx={activeX}
        cy={activeCompY}
        r={5.8}
        fill="#34d399"
        fillOpacity={0.22}
        pointerEvents="none"
      />
      <circle
        cx={activeX}
        cy={activeShiftY}
        r={5.8}
        fill="#38bdf8"
        fillOpacity={0.22}
        pointerEvents="none"
      />
      <circle
        cx={activeX}
        cy={activeIcpY}
        r={6.2}
        fill="#fb7185"
        fillOpacity={0.24}
        pointerEvents="none"
      />
    </svg>
  );
}

interface CorridorSnapshot {
  spherical: SphericalEntry;
  entryPoint: Vec3;
  result: MonteCarloResult;
}

interface EvaluatedCandidateRecord {
  index: number;
  thetaDeg: number;
  phiDeg: number;
  entryPoint: Vec3;
  rationale: string;
  collisionProbTotal: number;
  minDistanceP95Mm: number;
  pathLengthMm: number;
  elapsedMs: number;
  isWinner: boolean;
}

interface OptimizationIterationRecord {
  iteration: number;
  visualDiagnosis: string;
  toolCallTrace: ToolCallTrace;
  modelUsed: string;
  candidates: EvaluatedCandidateRecord[];
}

type RedTeamStressTestMetrics = NonNullable<
  RedTeamResponse["scenarios"][number]["stressTest"]
>;

interface ResolvedRedTeamScenario {
  id: string;
  name: string;
  description: string;
  perturbationOverrides: RedTeamResponse["scenarios"][number]["perturbationOverrides"];
  stressTest: RedTeamStressTestMetrics;
  evaluatedBy: "server" | "worker";
}

interface ResolvedRedTeamReport {
  certificateId: string;
  generatedAtIso: string;
  scenarios: ResolvedRedTeamScenario[];
  certificateSummary: string;
  residualRiskNotes: string[];
  overallStatus: RedTeamResponse["overallStatus"];
  disclaimer: string;
  modelUsed: string;
}

interface TraceLogEntry {
  id: string;
  timestamp: string;
  kind: "info" | "tool" | "worker" | "success" | "warn" | "error";
  title: string;
  detail: string;
}

const DEFAULT_CONSTRAINT_PROMPT =
  "Minimize vascular collision risk below 1% under 5mm downward gravity brain shift, 1.5mm entry registration error, and 1.0 deg angular error while keeping path length compact.";

const QUICK_PROMPTS = [
  "Strict vessel avoidance (<1% risk) with 6mm gravity brain shift and 1.5mm safety margin.",
  "High registration uncertainty (2.2mm entry sigma, 1.5 deg angle) — prioritize wide clearance.",
  "Compact path length while preserving <1% collision against tracts and ventricles.",
];

const FAILURE_FACTOR_LABELS: Record<FailureFactor, string> = {
  brain_shift: "Brain Shift",
  entry_registration: "Entry Registration",
  angular_error: "Angular Deflection",
  nominal_geometry: "Nominal Geometry",
  none: "None (Clear)",
};

const VALID_FAILURE_FACTORS = new Set<FailureFactor>([
  "brain_shift",
  "entry_registration",
  "angular_error",
  "nominal_geometry",
  "none",
]);

const CATEGORY_DOT_CLASS: Record<StructureCategory, string> = {
  vessel: "bg-rose-400",
  tract: "bg-sky-400",
  ventricle: "bg-blue-400",
  skull_boundary: "bg-slate-400",
};

const CATEGORY_BAR_CLASS: Record<StructureCategory, string> = {
  vessel: "bg-rose-500",
  tract: "bg-sky-400",
  ventricle: "bg-blue-400",
  skull_boundary: "bg-slate-400",
};

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toVec3(val: unknown): Vec3 | null {
  if (Array.isArray(val) && val.length === 3) {
    const x = toFiniteNumber(val[0]);
    const y = toFiniteNumber(val[1]);
    const z = toFiniteNumber(val[2]);
    if (x !== null && y !== null && z !== null) {
      return [x, y, z];
    }
  }
  return null;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function toFailureFactor(val: unknown): FailureFactor {
  if (typeof val === "string" && VALID_FAILURE_FACTORS.has(val as FailureFactor)) {
    return val as FailureFactor;
  }
  return "none";
}

function buildCompactTelemetry(r: MonteCarloResult): CompactTelemetry {
  const cleanByStructure: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.collisionProbByStructure)) {
    cleanByStructure[k] = clamp(Number.isFinite(v) ? v : 0, 0, 1);
  }
  return {
    collisionProbTotal: clamp(r.collisionProbTotal, 0, 1),
    collisionProbByStructure: cleanByStructure,
    minDistanceP95Mm: Number.isFinite(r.minDistanceP95Mm)
      ? r.minDistanceP95Mm
      : 0,
    pathLengthMm: Math.max(0.01, r.pathLengthMm),
    dominantFailureFactor: r.dominantFailureFactor,
  };
}

function parseCompiledConstraintsResponse(
  payload: unknown,
): CompiledConstraintsResponse | null {
  if (!isRecord(payload)) return null;

  const safetyMarginMm = toFiniteNumber(payload.safetyMarginMm);
  const cannulaRadiusMm = toFiniteNumber(payload.cannulaRadiusMm);
  const brainShiftMeanMm = toFiniteNumber(payload.brainShiftMeanMm);
  const sigmaEntryMm = toFiniteNumber(payload.sigmaEntryMm);
  const sigmaAngleDeg = toFiniteNumber(payload.sigmaAngleDeg);
  const targetCollisionProbMax = toFiniteNumber(payload.targetCollisionProbMax);
  const objWeights = isRecord(payload.objectiveWeights)
    ? payload.objectiveWeights
    : null;
  const safety = objWeights ? toFiniteNumber(objWeights.safety) : null;
  const pathLength = objWeights ? toFiniteNumber(objWeights.pathLength) : null;
  const clearance = objWeights ? toFiniteNumber(objWeights.clearance) : null;

  if (
    safetyMarginMm === null ||
    cannulaRadiusMm === null ||
    brainShiftMeanMm === null ||
    sigmaEntryMm === null ||
    sigmaAngleDeg === null ||
    targetCollisionProbMax === null ||
    safety === null ||
    pathLength === null ||
    clearance === null ||
    typeof payload.rationale !== "string" ||
    typeof payload.modelUsed !== "string"
  ) {
    return null;
  }

  return {
    safetyMarginMm: clamp(safetyMarginMm, 0.2, 8.0),
    cannulaRadiusMm: clamp(cannulaRadiusMm, 0.5, 4.0),
    brainShiftMeanMm: clamp(brainShiftMeanMm, 0, 15.0),
    sigmaEntryMm: clamp(sigmaEntryMm, 0.1, 6.0),
    sigmaAngleDeg: clamp(sigmaAngleDeg, 0.1, 5.0),
    targetCollisionProbMax: clamp(targetCollisionProbMax, 0.001, 0.25),
    objectiveWeights: {
      safety: clamp(safety, 0, 1),
      pathLength: clamp(pathLength, 0, 1),
      clearance: clamp(clearance, 0, 1),
    },
    rationale: payload.rationale,
    modelUsed: payload.modelUsed,
  };
}

function parseOptimizeCorridorResponse(
  payload: unknown,
): OptimizeCorridorResponse | null {
  if (!isRecord(payload)) return null;
  if (
    !Array.isArray(payload.candidates) ||
    typeof payload.visualDiagnosis !== "string" ||
    !isRecord(payload.toolCallTrace) ||
    typeof payload.modelUsed !== "string"
  ) {
    return null;
  }

  const candidates: OptimizeCorridorResponse["candidates"] = [];
  for (const item of payload.candidates) {
    if (!isRecord(item)) return null;
    const thetaDeg = toFiniteNumber(item.thetaDeg);
    const phiDeg = toFiniteNumber(item.phiDeg);
    if (
      thetaDeg === null ||
      phiDeg === null ||
      typeof item.rationale !== "string"
    ) {
      return null;
    }
    candidates.push({
      thetaDeg: clamp(thetaDeg, 5, 82),
      phiDeg: clamp(phiDeg, -180, 180),
      rationale: item.rationale,
    });
  }
  if (candidates.length === 0) return null;

  const rawTrace = payload.toolCallTrace;
  const traceArgs = isRecord(rawTrace.arguments) ? rawTrace.arguments : null;
  const toolCallTrace: ToolCallTrace = {
    toolName: "propose_candidate_corridors",
    iteration: clamp(
      Math.round(toFiniteNumber(rawTrace.iteration) ?? 1),
      1,
      3,
    ),
    timestampIso:
      typeof rawTrace.timestampIso === "string"
        ? rawTrace.timestampIso
        : new Date().toISOString(),
    modelUsed:
      typeof rawTrace.modelUsed === "string"
        ? rawTrace.modelUsed
        : payload.modelUsed,
    includedVisionSnapshot: Boolean(rawTrace.includedVisionSnapshot),
    rawCandidateCount: Math.max(
      0,
      Math.round(
        toFiniteNumber(rawTrace.rawCandidateCount) ?? candidates.length,
      ),
    ),
    clampedAdjustments: Math.max(
      0,
      Math.round(toFiniteNumber(rawTrace.clampedAdjustments) ?? 0),
    ),
    arguments: {
      visualDiagnosis:
        traceArgs && typeof traceArgs.visualDiagnosis === "string"
          ? traceArgs.visualDiagnosis
          : payload.visualDiagnosis,
      candidates: candidates.map((c) => ({
        thetaDeg: c.thetaDeg,
        phiDeg: c.phiDeg,
        rationale: c.rationale,
      })),
    },
  };

  return {
    candidates,
    visualDiagnosis: payload.visualDiagnosis,
    toolCallTrace,
    modelUsed: payload.modelUsed,
  };
}

function parseRedTeamResponse(payload: unknown): RedTeamResponse | null {
  if (!isRecord(payload)) return null;
  if (
    !Array.isArray(payload.scenarios) ||
    payload.scenarios.length === 0 ||
    typeof payload.certificateSummary !== "string" ||
    !Array.isArray(payload.residualRiskNotes) ||
    typeof payload.disclaimer !== "string" ||
    typeof payload.modelUsed !== "string"
  ) {
    return null;
  }

  const overallStatus =
    payload.overallStatus === "PASS" ||
    payload.overallStatus === "CONDITIONAL_PASS" ||
    payload.overallStatus === "FAIL"
      ? payload.overallStatus
      : null;
  if (!overallStatus) return null;

  const scenarios: RedTeamResponse["scenarios"] = [];
  for (const item of payload.scenarios) {
    if (!isRecord(item) || !isRecord(item.perturbationOverrides)) return null;
    const ov = item.perturbationOverrides;
    const sigmaEntryMm = toFiniteNumber(ov.sigmaEntryMm);
    const sigmaAngleDeg = toFiniteNumber(ov.sigmaAngleDeg);
    const brainShiftMeanMm = toFiniteNumber(ov.brainShiftMeanMm);
    const brainShiftVector = toVec3(ov.brainShiftVector);
    const safetyMarginMm = toFiniteNumber(ov.safetyMarginMm);

    if (
      typeof item.id !== "string" ||
      typeof item.name !== "string" ||
      typeof item.description !== "string" ||
      sigmaEntryMm === null ||
      sigmaAngleDeg === null ||
      brainShiftMeanMm === null ||
      brainShiftVector === null
    ) {
      return null;
    }

    let stressTest: RedTeamStressTestMetrics | undefined;
    if (isRecord(item.stressTest)) {
      const st = item.stressTest;
      const numSamples = toFiniteNumber(st.numSamples);
      const seed = toFiniteNumber(st.seed);
      const collisionProbTotal = toFiniteNumber(st.collisionProbTotal);
      const minDistanceP95Mm = toFiniteNumber(st.minDistanceP95Mm);
      const pathLengthMm = toFiniteNumber(st.pathLengthMm);
      const elapsedMs = toFiniteNumber(st.elapsedMs);
      const byStructure: Record<string, number> = {};
      if (isRecord(st.collisionProbByStructure)) {
        for (const [k, v] of Object.entries(st.collisionProbByStructure)) {
          const parsed = toFiniteNumber(v);
          if (parsed !== null) byStructure[k] = clamp(parsed, 0, 1);
        }
      }
      if (
        numSamples !== null &&
        seed !== null &&
        collisionProbTotal !== null &&
        minDistanceP95Mm !== null &&
        pathLengthMm !== null &&
        elapsedMs !== null &&
        typeof st.passed === "boolean"
      ) {
        stressTest = {
          numSamples: Math.max(1, Math.round(numSamples)),
          seed: Math.trunc(seed),
          collisionProbTotal: clamp(collisionProbTotal, 0, 1),
          collisionProbByStructure: byStructure,
          minDistanceP95Mm,
          pathLengthMm: Math.max(0.01, pathLengthMm),
          dominantFailureFactor: toFailureFactor(st.dominantFailureFactor),
          elapsedMs: Math.max(0, elapsedMs),
          passed: st.passed,
        };
      }
    }

    scenarios.push({
      id: item.id,
      name: item.name,
      description: item.description,
      perturbationOverrides: {
        sigmaEntryMm: clamp(sigmaEntryMm, 0.1, 8.0),
        sigmaAngleDeg: clamp(sigmaAngleDeg, 0.1, 6.0),
        brainShiftMeanMm: clamp(brainShiftMeanMm, 0, 20.0),
        brainShiftVector,
        ...(safetyMarginMm !== null
          ? { safetyMarginMm: clamp(safetyMarginMm, 0.2, 8.0) }
          : {}),
      },
      ...(stressTest ? { stressTest } : {}),
    });
  }

  const residualRiskNotes = payload.residualRiskNotes.filter(
    (note): note is string => typeof note === "string" && note.trim().length > 0,
  );

  return {
    scenarios,
    certificateSummary: payload.certificateSummary,
    residualRiskNotes,
    overallStatus,
    disclaimer: payload.disclaimer,
    modelUsed: payload.modelUsed,
  };
}

function riskColorClasses(prob: number): {
  text: string;
  badge: string;
  border: string;
} {
  if (prob < 0.01) {
    return {
      text: "text-emerald-400",
      badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
      border: "border-emerald-500/30",
    };
  }
  if (prob <= 0.15) {
    return {
      text: "text-amber-400",
      badge: "bg-amber-500/15 text-amber-300 border-amber-500/40",
      border: "border-amber-500/30",
    };
  }
  return {
    text: "text-rose-400",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/40",
    border: "border-rose-500/30",
  };
}

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (next: number) => void;
  disabled?: boolean;
}

function SliderRow({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  disabled,
}: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <label htmlFor={id} className="text-slate-300">
          {label}
        </label>
        <span className="font-mono font-medium text-cyan-300">
          {value.toFixed(step >= 1 ? 0 : step >= 0.5 ? 1 : 2)}
          {unit}
        </span>
      </div>
      <input
        id={id}
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}

export function SimForgeWorkbench() {
  const initialPhantom = PHANTOMS[0]!;

  const [phantomId, setPhantomId] = useState<PhantomId>(initialPhantom.id);
  const phantom = useMemo(() => getPhantomById(phantomId), [phantomId]);

  const [spherical, setSpherical] = useState<SphericalEntry>({
    ...initialPhantom.naiveEntrySpherical,
  });
  const [params, setParams] = useState<PerturbationParams>({
    ...initialPhantom.defaultParams,
    brainShiftVector: [
      ...initialPhantom.defaultParams.brainShiftVector,
    ] as Vec3,
  });

  const [mode, setMode] = useState<SimulationMode>("stochastic");
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("anterior");
  const [cameraResetNonce, setCameraResetNonce] = useState(0);
  const [showLabels, setShowLabels] = useState(false);

  const searchParams = useSearchParams();
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [hudExpanded, setHudExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>("physics");

  // Sync optional ?tab=... deep-link from the Judge Landing Page & auto-collapse drawer on mobile (< 1024px)
  useEffect(() => {
    const rawTab = searchParams.get("tab");
    const validTabs: DrawerTab[] = [
      "physics",
      "anatomy",
      "biomech",
      "pathology",
      "surgery",
      "gemini",
    ];
    const requestedTab = validTabs.find((t) => t === rawTab);
    if (requestedTab) {
      setActiveTab(requestedTab);
      if (requestedTab === "surgery") {
        setShowSurgeryOverlay(true);
      }
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        setDrawerOpen(true);
      }
      return;
    }
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setDrawerOpen(false);
    }
  }, [searchParams]);
  const [anatomyConfig, setAnatomyConfig] = useState<AnatomyConfig>(() => ({
    ...DEFAULT_ANATOMY_CONFIG,
    layers: { ...DEFAULT_ANATOMY_CONFIG.layers },
    clipping: { ...DEFAULT_ANATOMY_CONFIG.clipping },
  }));
  const [activeAnatomyPreset, setActiveAnatomyPreset] =
    useState<AnatomyPresetId | null>("translucent-full");

  // Stage 3: Monro-Kellie XPBD Biomechanics & Ghost Physics state
  const [headPitchDeg, setHeadPitchDeg] = useState(0);
  const [headRollDeg, setHeadRollDeg] = useState(0);
  const [csfDrainageFraction, setCsfDrainageFraction] = useState(0.35);
  const [parenchymaStiffnessKpa, setParenchymaStiffnessKpa] = useState(1.8);
  const [biomechPhysicsMask, setBiomechPhysicsMask] =
    useState<number>(BIOMECH_PHYS_ALL);
  const [coupleBiomechToCorridor, setCoupleBiomechToCorridor] = useState(false);
  const [showShiftVectors, setShowShiftVectors] = useState(false);
  const [showGhostAura, setShowGhostAura] = useState(true);
  const shiftVectorsUserTouchedRef = useRef(false);

  // Stage 4: Neuropathology & Intracranial Homeostasis (Monro-Kellie / Langfitt) state
  const [pathologyId, setPathologyId] = useState<PathologyId>("none");
  const [pathologyProgression, setPathologyProgression] = useState(0.55);
  const [pathologyChronicityMonths, setPathologyChronicityMonths] =
    useState(24);
  const [pathologyEdemaFactor, setPathologyEdemaFactor] = useState(0.45);
  const [pathologyMapMmHg, setPathologyMapMmHg] = useState(90);

  // Stage 5: Craniotomy, Durotomy & Pre-/Intra-/Post-Operative Timeline state
  const [surgeryApproachId, setSurgeryApproachId] =
    useState<SurgicalApproachId>("pterional");
  const [surgeryPhaseIndex, setSurgeryPhaseIndex] = useState<number>(3);
  const [intraOpCsfDrainageMl, setIntraOpCsfDrainageMl] = useState<number>(22);
  const [retractionIntensity, setRetractionIntensity] = useState<number>(0.35);
  const [interventionFraction, setInterventionFraction] =
    useState<number>(0.95);
  const [headElevationDeg, setHeadElevationDeg] = useState<number>(20);
  const [postOpRecoveryDays, setPostOpRecoveryDays] = useState<number>(7);
  const [showSurgeryOverlay, setShowSurgeryOverlay] = useState<boolean>(false);
  const [isSurgeryAutoPlaying, setIsSurgeryAutoPlaying] =
    useState<boolean>(false);

  const [result, setResult] = useState<MonteCarloResult | null>(null);
  const [workerRoundTripMs, setWorkerRoundTripMs] = useState<number>(0);
  const [isSimulating, setIsSimulating] = useState(false);

  // Gemini closed-loop state aligned 100% with M3 Zod contracts
  const [constraintPrompt, setConstraintPrompt] = useState(
    DEFAULT_CONSTRAINT_PROMPT,
  );
  const [userApiKey, setUserApiKey] = useState("");
  const [compiledConstraints, setCompiledConstraints] =
    useState<CompiledConstraintsResponse | null>(null);
  const [compiledDeltaNote, setCompiledDeltaNote] = useState<string | null>(
    null,
  );
  const [traceExpanded, setTraceExpanded] = useState(false);
  const [isCompiling, setIsCompiling] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [isRedTeaming, setIsRedTeaming] = useState(false);
  const [isPlanningScenario, setIsPlanningScenario] = useState(false);
  const [scenarioPlan, setScenarioPlan] = useState<PlanScenarioResponse | null>(
    null,
  );
  const [scenarioPlanError, setScenarioPlanError] = useState<string | null>(
    null,
  );
  const [scenarioBaselineSnapshot, setScenarioBaselineSnapshot] = useState<{
    approachId: SurgicalApproachId;
    phaseIndex: number;
    intraOpCsfDrainageMl: number;
    retractionIntensity: number;
    headElevationDeg: number;
    headPitchDeg: number;
    headRollDeg: number;
    biomechPhysicsMask: number;
    showSurgeryOverlay: boolean;
  } | null>(null);

  const [naiveBaseline, setNaiveBaseline] = useState<CorridorSnapshot | null>(
    null,
  );
  const [optimizedWinner, setOptimizedWinner] =
    useState<CorridorSnapshot | null>(null);
  const [comparisonView, setComparisonView] =
    useState<ComparisonView>("optimized");
  const [optimizationIterations, setOptimizationIterations] = useState<
    OptimizationIterationRecord[]
  >([]);
  const [selectedIterationIdx, setSelectedIterationIdx] = useState(0);
  const [redTeamReport, setRedTeamReport] =
    useState<ResolvedRedTeamReport | null>(null);
  const [traceLogs, setTraceLogs] = useState<TraceLogEntry[]>([
    {
      id: "init",
      timestamp: nowTimeLabel(),
      kind: "info",
      title: "Sandbox Initialized",
      detail:
        "Loaded Sylvian Fissure Corridor (Naive Entry). Switch Deterministic vs. Stochastic to expose hidden collision probability.",
    },
  ]);

  const viewportRef = useRef<NeuroViewport3DHandle | null>(null);
  const simRunIdRef = useRef(0);

  const entryPoint = useMemo(
    () =>
      sphericalToEntryPoint(
        spherical.thetaDeg,
        spherical.phiDeg,
        phantom.skullBoundary.radiusMm,
        phantom.skullBoundary.center,
      ),
    [phantom.skullBoundary.center, phantom.skullBoundary.radiusMm, spherical],
  );

  const appendTrace = useCallback(
    (kind: TraceLogEntry["kind"], title: string, detail: string) => {
      setTraceLogs((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowTimeLabel(),
          kind,
          title,
          detail,
        },
        ...prev.slice(0, 39),
      ]);
    },
    [],
  );

  const biomechResult = useMemo(
    () =>
      solveCranialBiomechanics({
        headPitchDeg,
        headRollDeg,
        csfDrainageFraction,
        parenchymaStiffnessKpa,
        physicsMask: biomechPhysicsMask,
      }),
    [
      biomechPhysicsMask,
      csfDrainageFraction,
      headPitchDeg,
      headRollDeg,
      parenchymaStiffnessKpa,
    ],
  );

  const skullOnReferenceResult = useMemo(
    () =>
      solveCranialBiomechanics({
        headPitchDeg,
        headRollDeg,
        csfDrainageFraction,
        parenchymaStiffnessKpa,
        physicsMask: biomechPhysicsMask | BIOMECH_PHYS_SKULL,
      }),
    [
      biomechPhysicsMask,
      csfDrainageFraction,
      headPitchDeg,
      headRollDeg,
      parenchymaStiffnessKpa,
    ],
  );

  const positionSweep = useMemo(
    () =>
      sweepSurgicalPositions({
        csfDrainageFraction,
        parenchymaStiffnessKpa,
        physicsMask: biomechPhysicsMask,
      }),
    [biomechPhysicsMask, csfDrainageFraction, parenchymaStiffnessKpa],
  );

  const skullPhysicsOn = (biomechPhysicsMask & BIOMECH_PHYS_SKULL) !== 0;
  const skullSagRatio = useMemo(() => {
    const base = Math.max(0.05, skullOnReferenceResult.meanDisplacementMm);
    return biomechResult.meanDisplacementMm / base;
  }, [biomechResult.meanDisplacementMm, skullOnReferenceResult.meanDisplacementMm]);

  const pathologyResult = useMemo(
    () =>
      solvePathologyHomeostasis({
        pathologyId,
        progression: pathologyProgression,
        chronicityMonths: pathologyChronicityMonths,
        edemaFactor: pathologyEdemaFactor,
        meanArterialPressureMmHg: pathologyMapMmHg,
      }),
    [
      pathologyChronicityMonths,
      pathologyEdemaFactor,
      pathologyId,
      pathologyMapMmHg,
      pathologyProgression,
    ],
  );

  const pathologySummary = useMemo(
    () => buildHomeostasisSummary(pathologyResult),
    [pathologyResult],
  );

  const surgeryTimeline = useMemo(
    () =>
      solveSurgeryTimeline({
        approachId: surgeryApproachId,
        pathologyId,
        progression: pathologyProgression,
        chronicityMonths: pathologyChronicityMonths,
        edemaFactor: pathologyEdemaFactor,
        meanArterialPressureMmHg: pathologyMapMmHg,
        intraOpCsfDrainageMl,
        retractionIntensity,
        interventionFraction,
        headElevationDeg,
        postOpRecoveryDays,
      }),
    [
      headElevationDeg,
      interventionFraction,
      intraOpCsfDrainageMl,
      pathologyChronicityMonths,
      pathologyEdemaFactor,
      pathologyId,
      pathologyMapMmHg,
      pathologyProgression,
      postOpRecoveryDays,
      retractionIntensity,
      surgeryApproachId,
    ],
  );

  const activeSurgeryPhase =
    surgeryTimeline.phases[clamp(Math.round(surgeryPhaseIndex), 0, 5)] ??
    surgeryTimeline.phases[0];

  // Auto-play 6-phase perioperative timeline every 1.8s when enabled
  useEffect(() => {
    if (!isSurgeryAutoPlaying) return;
    const timer = window.setInterval(() => {
      setSurgeryPhaseIndex((prev) => (prev + 1) % 6);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [isSurgeryAutoPlaying]);

  const effectiveBrainShiftVector: Vec3 = coupleBiomechToCorridor
    ? biomechResult.gravityVector
    : params.brainShiftVector;
  const effectiveBrainShiftMeanMm: number = coupleBiomechToCorridor
    ? biomechResult.meanDisplacementMm
    : params.brainShiftMeanMm;

  const buildRequest = useCallback(
    (
      overrideEntry?: Vec3,
      overrideParams?: Partial<PerturbationParams>,
    ): CorridorRequest => {
      const merged: PerturbationParams = {
        ...params,
        brainShiftMeanMm: effectiveBrainShiftMeanMm,
        brainShiftVector: effectiveBrainShiftVector,
        ...overrideParams,
      };
      const resolvedShiftVec = (overrideParams?.brainShiftVector ??
        merged.brainShiftVector) as Vec3;
      return {
        phantomId: phantom.id,
        entryPoint: overrideEntry ?? entryPoint,
        targetPoint: phantom.target.center,
        cannulaRadiusMm: merged.cannulaRadiusMm,
        safetyMarginMm: merged.safetyMarginMm,
        numSamples: merged.numSamples,
        sigmaEntryMm: merged.sigmaEntryMm,
        sigmaAngleDeg: merged.sigmaAngleDeg,
        brainShiftMeanMm: merged.brainShiftMeanMm,
        brainShiftVector: resolvedShiftVec,
        seed: merged.seed,
        maxVisualRays: 420,
      };
    },
    [
      effectiveBrainShiftMeanMm,
      effectiveBrainShiftVector,
      entryPoint,
      params,
      phantom.id,
      phantom.target.center,
    ],
  );

  // Trigger off-main-thread Web Worker simulation whenever geometry or physics change
  useEffect(() => {
    const runId = ++simRunIdRef.current;
    const req = buildRequest();
    setIsSimulating(true);
    const t0 = performance.now();

    runMonteCarloInWorker(req)
      .then((res) => {
        if (runId !== simRunIdRef.current) return;
        setResult(res);
        setWorkerRoundTripMs(performance.now() - t0);
        setIsSimulating(false);
      })
      .catch((err) => {
        if (runId !== simRunIdRef.current) return;
        setIsSimulating(false);
        appendTrace(
          "error",
          "Worker Simulation Failed",
          err instanceof Error ? err.message : "Unknown simulation error",
        );
      });
  }, [appendTrace, buildRequest]);

  const handleSelectPhantom = useCallback(
    (nextId: PhantomId) => {
      const nextPhantom = getPhantomById(nextId);
      setPhantomId(nextId);
      setSpherical({ ...nextPhantom.naiveEntrySpherical });
      setParams({
        ...nextPhantom.defaultParams,
        brainShiftVector: [
          ...nextPhantom.defaultParams.brainShiftVector,
        ] as Vec3,
      });
      setNaiveBaseline(null);
      setOptimizedWinner(null);
      setComparisonView("naive");
      setOptimizationIterations([]);
      setSelectedIterationIdx(0);
      setRedTeamReport(null);
      setCompiledConstraints(null);
      setCompiledDeltaNote(null);
      setScenarioPlan(null);
      setScenarioBaselineSnapshot(null);
      setScenarioPlanError(null);
      setHeadPitchDeg(0);
      setHeadRollDeg(0);
      setBiomechPhysicsMask(BIOMECH_PHYS_ALL);
      setShowSurgeryOverlay(false);
      setResult(null);
      setCameraPreset("anterior");
      setCameraResetNonce((n) => n + 1);
      appendTrace(
        "info",
        `Loaded ${nextPhantom.name}`,
        `Reset to Naive Corridor (θ=${nextPhantom.naiveEntrySpherical.thetaDeg}°, φ=${nextPhantom.naiveEntrySpherical.phiDeg}°).`,
      );
    },
    [appendTrace],
  );

  const handleResetNaive = useCallback(() => {
    setSpherical({ ...phantom.naiveEntrySpherical });
    setParams({
      ...phantom.defaultParams,
      brainShiftVector: [...phantom.defaultParams.brainShiftVector] as Vec3,
    });
    setCoupleBiomechToCorridor(false);
    setNaiveBaseline(null);
    setOptimizedWinner(null);
    setComparisonView("naive");
    setOptimizationIterations([]);
    setSelectedIterationIdx(0);
    setRedTeamReport(null);
    setCompiledConstraints(null);
    setCompiledDeltaNote(null);
    setScenarioPlan(null);
    setScenarioBaselineSnapshot(null);
    setScenarioPlanError(null);
    setHeadPitchDeg(0);
    setHeadRollDeg(0);
    setBiomechPhysicsMask(BIOMECH_PHYS_ALL);
    setShowSurgeryOverlay(false);
    setCameraResetNonce((n) => n + 1);
    appendTrace(
      "info",
      "Reset to Naive Corridor",
      `Restored θ=${phantom.naiveEntrySpherical.thetaDeg}°, φ=${phantom.naiveEntrySpherical.phiDeg}° and baseline stochastic parameters.`,
    );
  }, [appendTrace, phantom]);

  const handleSelectTab = useCallback((tab: DrawerTab) => {
    setActiveTab(tab);
    if (tab === "biomech" && !shiftVectorsUserTouchedRef.current) {
      setShowShiftVectors(true);
    }
    if (tab === "surgery") {
      setShowSurgeryOverlay(true);
    }
  }, []);

  const handleTogglePhysicsBit = useCallback((bit: number) => {
    setBiomechPhysicsMask((prev) => (prev ^ bit) >>> 0);
  }, []);

  const handleToggleDomainVisual = useCallback(
    (layerKeys: Array<keyof MniAnatomyLayerVisibility>) => {
      setActiveAnatomyPreset(null);
      setAnatomyConfig((prev) => {
        const currentlyVisible = layerKeys.some((k) => prev.layers[k]);
        const nextVal = !currentlyVisible;
        const nextLayers = { ...prev.layers };
        for (const k of layerKeys) {
          nextLayers[k] = nextVal;
        }
        return {
          ...prev,
          layers: nextLayers,
        };
      });
    },
    [],
  );

  const handleDemoGhostSkull = useCallback(() => {
    setActiveAnatomyPreset(null);
    setAnatomyConfig((prev) => ({
      ...prev,
      showMniAtlas: true,
      layers: {
        ...prev.layers,
        skullInner: false,
        skullOuter: false,
      },
    }));
    setBiomechPhysicsMask((prev) => (prev | BIOMECH_PHYS_SKULL) >>> 0);
    setShowGhostAura(true);
    setShowShiftVectors(true);
    shiftVectorsUserTouchedRef.current = true;
  }, []);

  const handleToggleCompareSkullPhysicsOff = useCallback(() => {
    setBiomechPhysicsMask((prev) => (prev ^ BIOMECH_PHYS_SKULL) >>> 0);
    setShowShiftVectors(true);
    shiftVectorsUserTouchedRef.current = true;
  }, []);

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraResetNonce((n) => n + 1);
  }, []);

  const handleFrameLesion = useCallback(() => {
    if (pathologyId === "none") return;
    setActiveAnatomyPreset(null);
    setAnatomyConfig((prev) => ({
      ...prev,
      showMniAtlas: true,
      cortexOpacity: prev.cortexOpacity > 0.36 ? 0.28 : prev.cortexOpacity,
      layers: {
        ...prev.layers,
        ventricles: true,
        arteries: true,
        cranialNerves: true,
      },
    }));
    setCameraPreset("lesion");
    setCameraResetNonce((n) => n + 1);
  }, [pathologyId]);

  const handleFrameApproach = useCallback(() => {
    setShowSurgeryOverlay(true);
    setActiveAnatomyPreset(null);
    setAnatomyConfig((prev) => ({
      ...prev,
      showMniAtlas: true,
      cortexOpacity: prev.cortexOpacity > 0.42 ? 0.32 : prev.cortexOpacity,
      layers: {
        ...prev.layers,
        ventricles: true,
        arteries: true,
        duraFalxTentorium: true,
        skullInner: true,
      },
    }));
    setCameraPreset("approach");
    setCameraResetNonce((n) => n + 1);
  }, []);

  const handleSelectSurgeryApproach = useCallback(
    (nextApproach: SurgicalApproachId) => {
      setSurgeryApproachId(nextApproach);
      setShowSurgeryOverlay(true);
      if (cameraPreset === "approach") {
        setCameraResetNonce((n) => n + 1);
      }
    },
    [cameraPreset],
  );

  const handleDownloadPerioperativeCertificate = useCallback(() => {
    const certPayload = {
      certificateId: `SIMFORGE-PERIOP-${surgeryTimeline.params.pathologyId.toUpperCase()}-${surgeryTimeline.params.approachId.toUpperCase()}-${Date.now()}`,
      generatedAtIso: new Date().toISOString(),
      disclaimer: COMPLIANCE_DISCLAIMER,
      atlasLabel: RESEARCH_ATLAS_LABEL,
      pathology: {
        id: surgeryTimeline.params.pathologyId,
        code: surgeryTimeline.params.pathologyCode,
        baselineHomeostasisState:
          surgeryTimeline.baselinePathology.homeostasisState,
        baselineIcpMmHg: surgeryTimeline.baselinePathology.equilibriumIcpMmHg,
        baselineLesionVolumeMl:
          surgeryTimeline.baselinePathology.lesionVolumeMl,
      },
      approach: {
        id: surgeryTimeline.approach.id,
        name: surgeryTimeline.approach.name,
        shortName: surgeryTimeline.approach.shortName,
        flapCenterSim3d: surgeryTimeline.approach.flapCenterSim3d,
        flapNormal: surgeryTimeline.approach.flapNormal,
        flapRadiusMm: surgeryTimeline.approach.flapRadiusMm,
        flapAreaCm2: surgeryTimeline.approach.flapAreaCm2,
        workingDepthMm: surgeryTimeline.approach.workingDepthMm,
        recommendedForActivePathology:
          surgeryTimeline.approach.recommendedForActivePathology,
      },
      corridorTargetSim3d: surgeryTimeline.corridorTargetSim3d,
      parameters: surgeryTimeline.params,
      safetyVerdict: surgeryTimeline.safetyVerdict,
      overallSafetyScore: surgeryTimeline.overallSafetyScore,
      summary: {
        peakNavDriftMm: surgeryTimeline.peakNavDriftMm,
        peakRetractorPressureMmHg: surgeryTimeline.peakRetractorPressureMmHg,
        durotomyTransmuralDeltaKpa: surgeryTimeline.durotomyTransmuralDeltaKpa,
        postOpReExpansionPct: surgeryTimeline.postOpReExpansionPct,
        postOpIcpReductionMmHg: surgeryTimeline.postOpIcpReductionMmHg,
      },
      alerts: surgeryTimeline.alerts,
      phases: surgeryTimeline.phases,
    };

    const blob = new Blob([JSON.stringify(certPayload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `simforge-perioperative-certificate-${surgeryTimeline.params.pathologyId}-${surgeryTimeline.params.approachId}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [surgeryTimeline]);

  const handleSelectPathology = useCallback(
    (nextId: PathologyId) => {
      const entry = getPathologyCatalogEntry(nextId);
      setPathologyId(nextId);
      setPathologyChronicityMonths(entry.defaultChronicityMonths);
      setPathologyEdemaFactor(entry.defaultEdemaFactor);
      if (nextId !== "none") {
        setPathologyProgression((prev) => (prev < 0.15 ? 0.55 : prev));
        setActiveAnatomyPreset(null);
        setAnatomyConfig((prev) => ({
          ...prev,
          showMniAtlas: true,
          cortexOpacity: prev.cortexOpacity > 0.4 ? 0.28 : prev.cortexOpacity,
          layers: {
            ...prev.layers,
            ventricles: true,
            arteries: true,
            cranialNerves: true,
          },
        }));
        setCameraPreset("lesion");
        setCameraResetNonce((n) => n + 1);
        appendTrace(
          "info",
          `Loaded Pathology: ${entry.shortName}`,
          `${entry.primaryMechanism} (anchor [${entry.anchorSim3dMm.join(", ")}] mm).`,
        );
      }
    },
    [appendTrace],
  );

  const handleApplyHomeostasisAB = useCallback(
    (modeAB: "chronic" | "acute") => {
      if (pathologyId === "none") {
        setPathologyId("intraventricular_tumor");
        setPathologyProgression(0.65);
        setPathologyEdemaFactor(0.55);
        setActiveAnatomyPreset(null);
        setAnatomyConfig((prev) => ({
          ...prev,
          showMniAtlas: true,
          cortexOpacity: prev.cortexOpacity > 0.4 ? 0.28 : prev.cortexOpacity,
          layers: { ...prev.layers, ventricles: true, arteries: true },
        }));
        setCameraPreset("lesion");
        setCameraResetNonce((n) => n + 1);
      }
      setPathologyChronicityMonths(modeAB === "chronic" ? 48 : 2);
    },
    [pathologyId],
  );

  const handleApplyAnatomyPreset = useCallback((preset: AnatomyPresetDef) => {
    setActiveAnatomyPreset(preset.id);
    setAnatomyConfig((prev) => ({
      ...prev,
      showMniAtlas: true,
      cortexOpacity: preset.cortexOpacity,
      layers: { ...preset.layers },
      clipping: { ...DEFAULT_CLIPPING_CONFIG },
    }));
  }, []);

  const handleToggleAnatomyLayer = useCallback(
    (key: keyof MniAnatomyLayerVisibility) => {
      setActiveAnatomyPreset(null);
      setAnatomyConfig((prev) => {
        const nextVal = !prev.layers[key];
        const isCortex = key === "cortexLeft" || key === "cortexRight";
        const nextOpacity =
          isCortex && nextVal && prev.cortexOpacity <= 0.005
            ? 0.36
            : prev.cortexOpacity;
        return {
          ...prev,
          cortexOpacity: nextOpacity,
          layers: {
            ...prev.layers,
            [key]: nextVal,
          },
        };
      });
    },
    [],
  );

  const handleCortexOpacityChange = useCallback((pct: number) => {
    const nextOpacity = clamp(pct / 100, 0, 1);
    setActiveAnatomyPreset(null);
    setAnatomyConfig((prev) => {
      const reviveCortex =
        nextOpacity > 0.01 &&
        !prev.layers.cortexLeft &&
        !prev.layers.cortexRight;
      return {
        ...prev,
        cortexOpacity: nextOpacity,
        layers: reviveCortex
          ? { ...prev.layers, cortexLeft: true, cortexRight: true }
          : prev.layers,
      };
    });
  }, []);

  const entryMni = useMemo<Vec3>(
    () => [entryPoint[0], entryPoint[2], entryPoint[1]],
    [entryPoint],
  );
  const targetMni = useMemo<Vec3>(
    () => [
      phantom.target.center[0],
      phantom.target.center[2],
      phantom.target.center[1],
    ],
    [phantom.target.center],
  );

  const buildHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const trimmedKey = userApiKey.trim();
    if (trimmedKey.length > 0) {
      headers["X-Gemini-Api-Key"] = trimmedKey;
    }
    return headers;
  }, [userApiKey]);

  const activeConstraintsSummary = useMemo(() => {
    if (compiledConstraints) {
      return `Target collisionProbTotal < ${(compiledConstraints.targetCollisionProbMax * 100).toFixed(2)}% | weights(safety=${compiledConstraints.objectiveWeights.safety.toFixed(2)}, pathLength=${compiledConstraints.objectiveWeights.pathLength.toFixed(2)}, clearance=${compiledConstraints.objectiveWeights.clearance.toFixed(2)}) | margin=${compiledConstraints.safetyMarginMm.toFixed(1)}mm | cannula=${compiledConstraints.cannulaRadiusMm.toFixed(1)}mm | shift=${compiledConstraints.brainShiftMeanMm.toFixed(1)}mm | sigmaEntry=${compiledConstraints.sigmaEntryMm.toFixed(1)}mm | sigmaAngle=${compiledConstraints.sigmaAngleDeg.toFixed(1)}deg. ${compiledConstraints.rationale}`;
    }
    return (
      constraintPrompt.trim() ||
      "Pre-clinical synthetic phantom corridor targeting <1% stochastic collision probability."
    );
  }, [compiledConstraints, constraintPrompt]);

  const handleCompileConstraints = useCallback(async () => {
    if (!constraintPrompt.trim() || isCompiling) return;
    setIsCompiling(true);
    appendTrace(
      "tool",
      "POST /api/gemini/compile-constraints",
      `Compiling prompt for ${phantom.name}...`,
    );

    try {
      const requestBody: CompileConstraintsRequest = {
        prompt: constraintPrompt.trim(),
        phantomId: phantom.id,
        currentParams: {
          safetyMarginMm: clamp(params.safetyMarginMm, 0, 10),
          cannulaRadiusMm: clamp(params.cannulaRadiusMm, 0.2, 5),
          brainShiftMeanMm: clamp(params.brainShiftMeanMm, 0, 20),
          sigmaEntryMm: clamp(params.sigmaEntryMm, 0, 10),
          sigmaAngleDeg: clamp(params.sigmaAngleDeg, 0, 10),
        },
      };

      const response = await fetch("/api/gemini/compile-constraints", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify(requestBody),
      });

      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const errMsg =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : `HTTP ${response.status} from compile-constraints`;
        throw new Error(errMsg);
      }

      const compiled = parseCompiledConstraintsResponse(payload);
      if (!compiled) {
        throw new Error("Invalid constraint schema returned by Gemini API.");
      }

      const prevShift = params.brainShiftMeanMm;
      const prevMargin = params.safetyMarginMm;
      const prevSigmaE = params.sigmaEntryMm;
      const prevSigmaA = params.sigmaAngleDeg;

      setCompiledConstraints(compiled);
      setParams((prev) => ({
        ...prev,
        cannulaRadiusMm: compiled.cannulaRadiusMm,
        safetyMarginMm: compiled.safetyMarginMm,
        sigmaEntryMm: compiled.sigmaEntryMm,
        sigmaAngleDeg: compiled.sigmaAngleDeg,
        brainShiftMeanMm: compiled.brainShiftMeanMm,
      }));

      const deltaParts: string[] = [];
      if (Math.abs(compiled.brainShiftMeanMm - prevShift) >= 0.05) {
        deltaParts.push(
          `shift ${prevShift.toFixed(1)}→${compiled.brainShiftMeanMm.toFixed(1)}mm`,
        );
      }
      if (Math.abs(compiled.safetyMarginMm - prevMargin) >= 0.05) {
        deltaParts.push(
          `margin ${prevMargin.toFixed(1)}→${compiled.safetyMarginMm.toFixed(1)}mm`,
        );
      }
      if (Math.abs(compiled.sigmaEntryMm - prevSigmaE) >= 0.05) {
        deltaParts.push(
          `σ_entry ${prevSigmaE.toFixed(1)}→${compiled.sigmaEntryMm.toFixed(1)}mm`,
        );
      }
      if (Math.abs(compiled.sigmaAngleDeg - prevSigmaA) >= 0.05) {
        deltaParts.push(
          `σ_angle ${prevSigmaA.toFixed(1)}→${compiled.sigmaAngleDeg.toFixed(1)}°`,
        );
      }
      const deltaSummary =
        deltaParts.length > 0
          ? `Physics envelope updated (${deltaParts.join(" · ")}). A higher risk readout reflects stricter safety margins on the current corridor before optimization — run Autonomous Optimization next.`
          : "Compiled objective weights & target threshold. Run Autonomous Optimization next to steer the corridor.";
      setCompiledDeltaNote(deltaSummary);

      appendTrace(
        "success",
        `Constraints Compiled (${compiled.modelUsed})`,
        `Target <${(compiled.targetCollisionProbMax * 100).toFixed(2)}% | ${deltaParts.length > 0 ? deltaParts.join(", ") : `shift=${compiled.brainShiftMeanMm.toFixed(1)}mm, margin=${compiled.safetyMarginMm.toFixed(1)}mm`} — click Run Autonomous Optimization to adapt the corridor.`,
      );
    } catch (err) {
      appendTrace(
        "error",
        "Constraint Compilation Failed",
        err instanceof Error ? err.message : "Failed to compile constraints",
      );
    } finally {
      setIsCompiling(false);
    }
  }, [
    appendTrace,
    buildHeaders,
    constraintPrompt,
    isCompiling,
    params,
    phantom.id,
    phantom.name,
  ]);

  const handleRunAutonomousOptimization = useCallback(async () => {
    if (isOptimizing) return;
    setIsOptimizing(true);
    setMode("stochastic");
    setRedTeamReport(null);
    setOptimizationIterations([]);
    setSelectedIterationIdx(0);

    try {
      let currentSpherical: SphericalEntry = { ...spherical };
      let currentEntryPt: Vec3 = [...entryPoint] as Vec3;
      let currentResult: MonteCarloResult =
        result ?? (await runMonteCarloInWorker(buildRequest(currentEntryPt)));

      const initialBaseline: CorridorSnapshot = {
        spherical: { ...currentSpherical },
        entryPoint: [...currentEntryPt] as Vec3,
        result: currentResult,
      };
      // Preserve the original Naive Corridor baseline across repeated optimization runs
      if (!naiveBaseline) {
        setNaiveBaseline(initialBaseline);
      }

      const targetMaxProb =
        compiledConstraints?.targetCollisionProbMax ?? 0.01;
      const triedEntries: OptimizeCorridorRequest["triedEntries"] = [
        {
          thetaDeg: currentSpherical.thetaDeg,
          phiDeg: currentSpherical.phiDeg,
          collisionProbTotal: clamp(currentResult.collisionProbTotal, 0, 1),
        },
      ];
      const collectedIterations: OptimizationIterationRecord[] = [];

      appendTrace(
        "tool",
        "Autonomous Optimization Started",
        `Baseline risk: ${(currentResult.collisionProbTotal * 100).toFixed(1)}% (dominant: ${FAILURE_FACTOR_LABELS[currentResult.dominantFailureFactor]}). Target: <${(targetMaxProb * 100).toFixed(2)}%.`,
      );

      let bestOverall: CorridorSnapshot = initialBaseline;

      for (let iteration = 1; iteration <= 3; iteration++) {
        const snapshotBase64 = viewportRef.current?.captureSnapshot() ?? null;
        appendTrace(
          "tool",
          `Iter ${iteration}/3 — POST /api/gemini/optimize-corridor`,
          `Sending WebGL PNG snapshot (${snapshotBase64 ? `${Math.round(snapshotBase64.length / 1024)} KB` : "none"}) + telemetry (${triedEntries.length} tried entries).`,
        );

        const requestBody: OptimizeCorridorRequest = {
          phantomId: phantom.id,
          currentEntry: {
            thetaDeg: currentSpherical.thetaDeg,
            phiDeg: currentSpherical.phiDeg,
          },
          telemetry: buildCompactTelemetry(currentResult),
          ...(snapshotBase64 ? { canvasSnapshotBase64: snapshotBase64 } : {}),
          iteration,
          triedEntries: triedEntries.slice(-32),
          constraintsSummary: activeConstraintsSummary.slice(0, 1200),
        };

        const response = await fetch("/api/gemini/optimize-corridor", {
          method: "POST",
          headers: buildHeaders(),
          body: JSON.stringify(requestBody),
        });

        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const errMsg =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : `HTTP ${response.status} from optimize-corridor`;
          throw new Error(errMsg);
        }

        const parsed = parseOptimizeCorridorResponse(payload);
        if (!parsed) {
          throw new Error(
            "Invalid optimize-corridor response schema returned by Gemini API.",
          );
        }

        appendTrace(
          "info",
          `Vision Diagnosis (Iter ${iteration} · ${parsed.modelUsed})`,
          parsed.visualDiagnosis,
        );

        appendTrace(
          "worker",
          `${parsed.toolCallTrace.toolName} → Evaluating ${parsed.candidates.length} Candidates`,
          parsed.candidates
            .map(
              (c, idx) =>
                `#${idx + 1} (θ=${c.thetaDeg.toFixed(1)}°, φ=${c.phiDeg.toFixed(1)}°)`,
            )
            .join(" | "),
        );

        const evaluated: Array<{
          index: number;
          thetaDeg: number;
          phiDeg: number;
          entryPoint: Vec3;
          rationale: string;
          mc: MonteCarloResult;
        }> = [];

        for (let idx = 0; idx < parsed.candidates.length; idx++) {
          const cand = parsed.candidates[idx]!;
          const candEntryPt = sphericalToEntryPoint(
            cand.thetaDeg,
            cand.phiDeg,
            phantom.skullBoundary.radiusMm,
            phantom.skullBoundary.center,
          );
          const mc = await runMonteCarloInWorker(buildRequest(candEntryPt));
          evaluated.push({
            index: idx + 1,
            thetaDeg: cand.thetaDeg,
            phiDeg: cand.phiDeg,
            entryPoint: candEntryPt,
            rationale: cand.rationale,
            mc,
          });
          triedEntries.push({
            thetaDeg: cand.thetaDeg,
            phiDeg: cand.phiDeg,
            collisionProbTotal: clamp(mc.collisionProbTotal, 0, 1),
          });
        }

        const ranked = [...evaluated].sort((a, b) => {
          if (
            Math.abs(a.mc.collisionProbTotal - b.mc.collisionProbTotal) > 1e-4
          ) {
            return a.mc.collisionProbTotal - b.mc.collisionProbTotal;
          }
          if (Math.abs(b.mc.minDistanceP95Mm - a.mc.minDistanceP95Mm) > 0.1) {
            return b.mc.minDistanceP95Mm - a.mc.minDistanceP95Mm;
          }
          return a.mc.pathLengthMm - b.mc.pathLengthMm;
        });

        const winner = ranked[0]!;

        const iterRecord: OptimizationIterationRecord = {
          iteration,
          visualDiagnosis: parsed.visualDiagnosis,
          toolCallTrace: parsed.toolCallTrace,
          modelUsed: parsed.modelUsed,
          candidates: evaluated.map((ev) => ({
            index: ev.index,
            thetaDeg: ev.thetaDeg,
            phiDeg: ev.phiDeg,
            entryPoint: ev.entryPoint,
            rationale: ev.rationale,
            collisionProbTotal: ev.mc.collisionProbTotal,
            minDistanceP95Mm: ev.mc.minDistanceP95Mm,
            pathLengthMm: ev.mc.pathLengthMm,
            elapsedMs: ev.mc.elapsedMs,
            isWinner: ev.index === winner.index,
          })),
        };
        collectedIterations.push(iterRecord);
        setOptimizationIterations([...collectedIterations]);
        setSelectedIterationIdx(collectedIterations.length - 1);

        if (
          winner.mc.collisionProbTotal <= bestOverall.result.collisionProbTotal
        ) {
          bestOverall = {
            spherical: {
              thetaDeg: winner.thetaDeg,
              phiDeg: winner.phiDeg,
            },
            entryPoint: [...winner.entryPoint] as Vec3,
            result: winner.mc,
          };
        }

        currentSpherical = {
          thetaDeg: winner.thetaDeg,
          phiDeg: winner.phiDeg,
        };
        currentEntryPt = [...winner.entryPoint] as Vec3;
        currentResult = winner.mc;

        setSpherical(currentSpherical);
        setResult(currentResult);

        appendTrace(
          winner.mc.collisionProbTotal < targetMaxProb ? "success" : "worker",
          `Iter ${iteration} Winner: ${(winner.mc.collisionProbTotal * 100).toFixed(2)}% Risk`,
          `θ=${winner.thetaDeg.toFixed(1)}°, φ=${winner.phiDeg.toFixed(1)}° | P95=${winner.mc.minDistanceP95Mm.toFixed(2)}mm | L=${winner.mc.pathLengthMm.toFixed(1)}mm — ${winner.rationale}`,
        );

        if (winner.mc.collisionProbTotal < targetMaxProb) {
          break;
        }

        // Brief frame settle so next snapshot reflects updated 3D cloud
        await new Promise((resolve) => setTimeout(resolve, 140));
      }

      setSpherical(bestOverall.spherical);
      setResult(bestOverall.result);
      setOptimizedWinner(bestOverall);
      setComparisonView("optimized");
    } catch (err) {
      appendTrace(
        "error",
        "Autonomous Optimization Error",
        err instanceof Error ? err.message : "Optimization failed",
      );
    } finally {
      setIsOptimizing(false);
    }
  }, [
    activeConstraintsSummary,
    appendTrace,
    buildHeaders,
    buildRequest,
    compiledConstraints,
    entryPoint,
    isOptimizing,
    naiveBaseline,
    phantom.id,
    phantom.skullBoundary.center,
    phantom.skullBoundary.radiusMm,
    result,
    spherical,
  ]);

  const handleRunRedTeam = useCallback(async () => {
    if (isRedTeaming) return;
    setIsRedTeaming(true);

    try {
      const activeEntry: SphericalEntry = optimizedWinner
        ? optimizedWinner.spherical
        : spherical;
      const activeEntryPt: Vec3 = optimizedWinner
        ? optimizedWinner.entryPoint
        : entryPoint;
      const activeResult: MonteCarloResult =
        optimizedWinner?.result ??
        result ??
        (await runMonteCarloInWorker(buildRequest(activeEntryPt)));

      appendTrace(
        "tool",
        "POST /api/gemini/red-team",
        `Requesting adversarial stress scenarios + server Monte Carlo verification for θ=${activeEntry.thetaDeg.toFixed(1)}°, φ=${activeEntry.phiDeg.toFixed(1)}°...`,
      );

      const requestBody: RedTeamRequest = {
        phantomId: phantom.id,
        winningEntry: {
          thetaDeg: activeEntry.thetaDeg,
          phiDeg: activeEntry.phiDeg,
        },
        baselineTelemetry: buildCompactTelemetry(activeResult),
        constraintsSummary: activeConstraintsSummary.slice(0, 2000),
        baseParams: {
          cannulaRadiusMm: clamp(params.cannulaRadiusMm, 0.5, 4.0),
          safetyMarginMm: clamp(params.safetyMarginMm, 0.2, 8.0),
          numSamples: clamp(Math.round(params.numSamples), 500, 10000),
          sigmaEntryMm: clamp(params.sigmaEntryMm, 0.1, 6.0),
          sigmaAngleDeg: clamp(params.sigmaAngleDeg, 0.1, 5.0),
          brainShiftMeanMm: clamp(params.brainShiftMeanMm, 0, 15.0),
          brainShiftVector: [...params.brainShiftVector] as Vec3,
          seed: Math.trunc(params.seed),
        },
        runServerStressTest: true,
      };

      const response = await fetch("/api/gemini/red-team", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify(requestBody),
      });

      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const errMsg =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : `HTTP ${response.status} from red-team`;
        throw new Error(errMsg);
      }

      const parsed = parseRedTeamResponse(payload);
      if (!parsed) {
        throw new Error(
          "Invalid red-team response schema returned by Gemini API.",
        );
      }

      const resolvedScenarios: ResolvedRedTeamScenario[] = [];
      for (let idx = 0; idx < parsed.scenarios.length; idx++) {
        const sc = parsed.scenarios[idx]!;
        let stressTest = sc.stressTest;
        let evaluatedBy: "server" | "worker" = "server";

        if (!stressTest) {
          evaluatedBy = "worker";
          const workerRes = await runMonteCarloInWorker(
            buildRequest(activeEntryPt, {
              sigmaEntryMm: sc.perturbationOverrides.sigmaEntryMm,
              sigmaAngleDeg: sc.perturbationOverrides.sigmaAngleDeg,
              brainShiftMeanMm: sc.perturbationOverrides.brainShiftMeanMm,
              brainShiftVector: sc.perturbationOverrides.brainShiftVector,
              safetyMarginMm:
                sc.perturbationOverrides.safetyMarginMm ??
                params.safetyMarginMm,
              seed: params.seed + 1009 * (idx + 1),
            }),
          );
          stressTest = {
            numSamples: workerRes.numSamples,
            seed: workerRes.seed,
            collisionProbTotal: workerRes.collisionProbTotal,
            collisionProbByStructure: { ...workerRes.collisionProbByStructure },
            minDistanceP95Mm: workerRes.minDistanceP95Mm,
            pathLengthMm: workerRes.pathLengthMm,
            dominantFailureFactor: workerRes.dominantFailureFactor,
            elapsedMs: workerRes.elapsedMs,
            passed: workerRes.collisionProbTotal < 0.05,
          };
        }

        resolvedScenarios.push({
          id: sc.id,
          name: sc.name,
          description: sc.description,
          perturbationOverrides: sc.perturbationOverrides,
          stressTest,
          evaluatedBy,
        });

        appendTrace(
          stressTest.passed ? "success" : "warn",
          `Red-Team [${evaluatedBy}]: ${sc.name} — ${stressTest.passed ? "PASS" : "BREACH"}`,
          `Risk ${(stressTest.collisionProbTotal * 100).toFixed(2)}% | P95=${stressTest.minDistanceP95Mm.toFixed(2)}mm | shift=${sc.perturbationOverrides.brainShiftMeanMm.toFixed(1)}mm | σ_ang=${sc.perturbationOverrides.sigmaAngleDeg.toFixed(1)}°`,
        );
      }

      const report: ResolvedRedTeamReport = {
        certificateId: `SIMFORGE-${phantom.id.toUpperCase()}-${Date.now()}`,
        generatedAtIso: new Date().toISOString(),
        scenarios: resolvedScenarios,
        certificateSummary: parsed.certificateSummary,
        residualRiskNotes: parsed.residualRiskNotes,
        overallStatus: parsed.overallStatus,
        disclaimer: parsed.disclaimer,
        modelUsed: parsed.modelUsed,
      };

      setRedTeamReport(report);
      appendTrace(
        report.overallStatus === "PASS" ? "success" : "warn",
        `Geometric Robustness Certificate Issued (${report.overallStatus})`,
        `${report.modelUsed} · Ready for JSON export.`,
      );
    } catch (err) {
      appendTrace(
        "error",
        "Red-Team Stress Test Failed",
        err instanceof Error ? err.message : "Red-team request failed",
      );
    } finally {
      setIsRedTeaming(false);
    }
  }, [
    activeConstraintsSummary,
    appendTrace,
    buildHeaders,
    buildRequest,
    entryPoint,
    isRedTeaming,
    optimizedWinner,
    params,
    phantom.id,
    result,
    spherical,
  ]);

  const applyScenarioPlanToScene = useCallback(
    (plan: PlanScenarioResponse["plan"]) => {
      setSurgeryApproachId(plan.recommendedApproachId);
      setIntraOpCsfDrainageMl(plan.intraOpCsfDrainageMl);
      setRetractionIntensity(plan.retractionIntensity);
      setHeadElevationDeg(plan.headElevationDeg);
      setHeadPitchDeg(plan.recommendedHeadPitchDeg);
      setHeadRollDeg(plan.recommendedHeadRollDeg);
      setSurgeryPhaseIndex(plan.recommendedPhaseIndex);
      setShowSurgeryOverlay(true);
      setIsSurgeryAutoPlaying(false);
      if (plan.enforceFullGhostPhysics) {
        setBiomechPhysicsMask(BIOMECH_PHYS_ALL);
      }
      setCameraPreset("approach");
      setCameraResetNonce((n) => n + 1);
    },
    [],
  );

  const handleRevertScenarioPlan = useCallback(() => {
    if (!scenarioBaselineSnapshot) return;
    setSurgeryApproachId(scenarioBaselineSnapshot.approachId);
    setSurgeryPhaseIndex(scenarioBaselineSnapshot.phaseIndex);
    setIntraOpCsfDrainageMl(scenarioBaselineSnapshot.intraOpCsfDrainageMl);
    setRetractionIntensity(scenarioBaselineSnapshot.retractionIntensity);
    setHeadElevationDeg(scenarioBaselineSnapshot.headElevationDeg);
    setHeadPitchDeg(scenarioBaselineSnapshot.headPitchDeg);
    setHeadRollDeg(scenarioBaselineSnapshot.headRollDeg);
    setBiomechPhysicsMask(scenarioBaselineSnapshot.biomechPhysicsMask);
    setShowSurgeryOverlay(scenarioBaselineSnapshot.showSurgeryOverlay);
    setCameraResetNonce((n) => n + 1);
    appendTrace(
      "info",
      "Reverted to Pre-Gemini Baseline",
      `Restored ${scenarioBaselineSnapshot.approachId} approach & baseline physics state.`,
    );
  }, [appendTrace, scenarioBaselineSnapshot]);

  const handleRunGeminiScenarioPlan = useCallback(async () => {
    if (isPlanningScenario) return;
    setIsPlanningScenario(true);
    setScenarioPlanError(null);

    const baselineSnap = {
      approachId: surgeryApproachId,
      phaseIndex: surgeryPhaseIndex,
      intraOpCsfDrainageMl,
      retractionIntensity,
      headElevationDeg,
      headPitchDeg,
      headRollDeg,
      biomechPhysicsMask,
      showSurgeryOverlay,
    };
    setScenarioBaselineSnapshot(baselineSnap);

    appendTrace(
      "tool",
      "POST /api/gemini/plan-scenario (Vision + Physics Verifier)",
      `Auditing ${pathologyId} + ${surgeryApproachId} + Ghost Physics mask=0x${biomechPhysicsMask.toString(16)}…`,
    );

    try {
      const snapshot = viewportRef.current?.captureSnapshot() ?? undefined;
      const res = await fetch("/api/gemini/plan-scenario", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({
          pathologyId,
          progression: pathologyProgression,
          chronicityMonths: pathologyChronicityMonths,
          edemaFactor: pathologyEdemaFactor,
          meanArterialPressureMmHg: pathologyMapMmHg,
          approachId: surgeryApproachId,
          phaseIndex: surgeryPhaseIndex,
          intraOpCsfDrainageMl,
          retractionIntensity,
          interventionFraction,
          headElevationDeg,
          postOpRecoveryDays,
          headPitchDeg,
          headRollDeg,
          csfDrainageFraction,
          parenchymaStiffnessKpa,
          biomechPhysicsMask,
          canvasSnapshotBase64: snapshot,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const msg =
          typeof data?.error === "string"
            ? data.error
            : `Scenario audit failed (HTTP ${res.status})`;
        setScenarioPlanError(msg);
        appendTrace("error", "Gemini Perioperative Plan Failed", msg);
        return;
      }

      const parsed = data as PlanScenarioResponse;
      setScenarioPlan(parsed);
      applyScenarioPlanToScene(parsed.plan);
      appendTrace(
        "success",
        `Stages 3–5 Perioperative Plan Applied (${parsed.plannedMetrics.overallSafetyScore}/100 ${parsed.plannedMetrics.safetyVerdict})`,
        `${parsed.baselineMetrics.approachId} → ${parsed.plannedMetrics.approachId} · Craniotomy Score ${parsed.baselineMetrics.overallSafetyScore} → ${parsed.plannedMetrics.overallSafetyScore} · Retractor ${parsed.baselineMetrics.peakRetractorPressureMmHg} → ${parsed.plannedMetrics.peakRetractorPressureMmHg} mmHg (${parsed.model}). Note: Stage 1 cannula Monte Carlo risk is independent.`,
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to reach Gemini copilot";
      setScenarioPlanError(msg);
      appendTrace("error", "Gemini Perioperative Plan Error", msg);
    } finally {
      setIsPlanningScenario(false);
    }
  }, [
    appendTrace,
    applyScenarioPlanToScene,
    biomechPhysicsMask,
    buildHeaders,
    csfDrainageFraction,
    headElevationDeg,
    headPitchDeg,
    headRollDeg,
    interventionFraction,
    intraOpCsfDrainageMl,
    isPlanningScenario,
    parenchymaStiffnessKpa,
    pathologyChronicityMonths,
    pathologyEdemaFactor,
    pathologyId,
    pathologyMapMmHg,
    pathologyProgression,
    postOpRecoveryDays,
    retractionIntensity,
    showSurgeryOverlay,
    surgeryApproachId,
    surgeryPhaseIndex,
  ]);

  const handleToggleComparison = useCallback(
    (view: ComparisonView) => {
      setComparisonView(view);
      if (view === "naive" && naiveBaseline) {
        setSpherical({ ...naiveBaseline.spherical });
      } else if (view === "optimized" && optimizedWinner) {
        setSpherical({ ...optimizedWinner.spherical });
      }
    },
    [naiveBaseline, optimizedWinner],
  );

  const handleDownloadCertificate = useCallback(() => {
    const activeResult = optimizedWinner?.result ?? result;
    if (!activeResult) return;

    const activeEntry = optimizedWinner?.spherical ?? spherical;
    const activeEntryPt = optimizedWinner?.entryPoint ?? entryPoint;
    const targetMax = compiledConstraints?.targetCollisionProbMax ?? 0.01;

    const certPayload = {
      certificateId:
        redTeamReport?.certificateId ??
        `SIMFORGE-${phantom.id.toUpperCase()}-${Date.now()}`,
      generatedAtIso:
        redTeamReport?.generatedAtIso ?? new Date().toISOString(),
      disclaimer: redTeamReport?.disclaimer ?? COMPLIANCE_DISCLAIMER,
      phantomId: phantom.id,
      phantomName: phantom.name,
      atlasLabel: RESEARCH_ATLAS_LABEL,
      nominalEntrySpherical: activeEntry,
      nominalEntryPoint: activeEntryPt,
      targetPoint: phantom.target.center,
      baselineCollisionProb:
        naiveBaseline?.result.collisionProbTotal ??
        activeResult.collisionProbTotal,
      optimizedCollisionProb: activeResult.collisionProbTotal,
      optimizedMinDistanceP95Mm: activeResult.minDistanceP95Mm,
      pathLengthMm: activeResult.pathLengthMm,
      dominantFailureFactor: activeResult.dominantFailureFactor,
      compiledConstraints,
      optimizationIterations: optimizationIterations.map((it) => ({
        iteration: it.iteration,
        modelUsed: it.modelUsed,
        visualDiagnosis: it.visualDiagnosis,
        toolCallTrace: it.toolCallTrace,
        evaluatedCandidates: it.candidates,
      })),
      overallStatus:
        redTeamReport?.overallStatus ??
        (activeResult.collisionProbTotal < targetMax
          ? "CONDITIONAL_PASS"
          : "FAIL"),
      certificateSummary:
        redTeamReport?.certificateSummary ??
        "Geometric robustness snapshot exported from SimForge: Neuro-Corridor.",
      residualRiskNotes: redTeamReport?.residualRiskNotes ?? [],
      modelUsed: redTeamReport?.modelUsed ?? compiledConstraints?.modelUsed ?? null,
      redTeamScenarios: (redTeamReport?.scenarios ?? []).map((sc) => ({
        id: sc.id,
        name: sc.name,
        description: sc.description,
        evaluatedBy: sc.evaluatedBy,
        perturbationOverrides: sc.perturbationOverrides,
        stressTest: sc.stressTest,
      })),
    };

    const blob = new Blob([JSON.stringify(certPayload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `simforge-certificate-${phantom.id}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [
    compiledConstraints,
    entryPoint,
    naiveBaseline,
    optimizationIterations,
    optimizedWinner,
    phantom.id,
    phantom.name,
    phantom.target.center,
    redTeamReport,
    result,
    spherical,
  ]);

  const displayedRiskProb = useMemo(() => {
    if (!result) return 0;
    if (mode === "deterministic") {
      return result.deterministicCollision ? 1 : 0;
    }
    return result.collisionProbTotal;
  }, [mode, result]);

  const riskColors = riskColorClasses(displayedRiskProb);

  const sortedStructureRisks = useMemo(() => {
    return phantom.structures
      .map((s) => ({
        structure: s,
        prob: result?.collisionProbByStructure[s.id] ?? 0,
      }))
      .sort((a, b) => b.prob - a.prob);
  }, [phantom.structures, result]);

  const activeIteration =
    optimizationIterations[
      clamp(
        selectedIterationIdx,
        0,
        Math.max(0, optimizationIterations.length - 1),
      )
    ] ?? null;

  const isBusy =
    isCompiling || isOptimizing || isRedTeaming || isPlanningScenario;

  const geminiScenarioCopilotCard = (
    <div className="space-y-2 rounded-xl border border-violet-500/35 bg-gradient-to-br from-violet-950/40 via-slate-950/80 to-cyan-950/30 p-2.5 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-violet-200">
          <Sparkles className="h-3 w-3 text-violet-400" />
          Gemini 3.5 Flash Copilot
        </span>
        <span className="rounded bg-violet-500/20 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold text-violet-200 ring-1 ring-violet-400/35">
          VISION + PHYSICS VERIFIER
        </span>
      </div>

      <button
        type="button"
        disabled={isBusy}
        onClick={handleRunGeminiScenarioPlan}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-500 to-cyan-500 px-2.5 py-2 text-[11px] font-bold text-white shadow-md shadow-violet-950/40 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPlanningScenario ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        <span>
          {isPlanningScenario
            ? "Inspecting 3D Scene & Verifying Physics…"
            : "Audit 3D Scene & Auto-Plan Approach"}
        </span>
      </button>

      {scenarioPlanError && (
        <div className="rounded-md border border-rose-500/40 bg-rose-950/40 px-2 py-1.5 text-[10px] text-rose-200">
          {scenarioPlanError}
        </div>
      )}

      {scenarioPlan && (
        <div className="space-y-2 border-t border-violet-500/20 pt-2 text-[10px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] font-semibold text-emerald-300">
              ✓ Verified by Deterministic Solver ({scenarioPlan.model})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => applyScenarioPlanToScene(scenarioPlan.plan)}
                className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                Re-Apply
              </button>
              {scenarioBaselineSnapshot && (
                <button
                  type="button"
                  onClick={handleRevertScenarioPlan}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:text-white"
                >
                  Revert
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800/90 bg-slate-950/80 p-1.5 font-mono text-[9px]">
            <div>
              <div className="text-[8px] uppercase text-slate-400">Score</div>
              <div className="mt-0.5 font-semibold text-emerald-300">
                {scenarioPlan.baselineMetrics.overallSafetyScore.toFixed(0)} →{" "}
                {scenarioPlan.plannedMetrics.overallSafetyScore.toFixed(0)}
              </div>
            </div>
            <div>
              <div className="text-[8px] uppercase text-slate-400">
                Retractor
              </div>
              <div className="mt-0.5 font-semibold text-cyan-300">
                {scenarioPlan.baselineMetrics.peakRetractorPressureMmHg.toFixed(
                  1,
                )}{" "}
                →{" "}
                {scenarioPlan.plannedMetrics.peakRetractorPressureMmHg.toFixed(
                  1,
                )}
              </div>
            </div>
            <div>
              <div className="text-[8px] uppercase text-slate-400">Shift</div>
              <div className="mt-0.5 font-semibold text-amber-300">
                {scenarioPlan.baselineMetrics.biomechMidlineShiftMm.toFixed(1)}{" "}
                → {scenarioPlan.plannedMetrics.biomechMidlineShiftMm.toFixed(1)}{" "}
                mm
              </div>
            </div>
          </div>

          <p className="leading-snug text-slate-200">
            <strong className="text-violet-300">Visual Audit: </strong>
            {scenarioPlan.visualSceneAudit}
          </p>
          <p className="leading-snug text-slate-300">
            <strong className="text-amber-300">Ghost Physics: </strong>
            {scenarioPlan.ghostPhysicsAnalysis}
          </p>
          <ul className="list-disc space-y-0.5 pl-3 text-[9.5px] text-slate-400">
            {scenarioPlan.riskMitigations.slice(0, 3).map((item, idx) => (
              <li key={idx} className="leading-snug">
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative flex flex-1 overflow-hidden bg-[#050914]">
      {/* Full-Bleed Interactive 3D Viewport (~80%+ screen area) */}
      <div className="absolute inset-0">
        <NeuroViewport3D
          ref={viewportRef}
          phantom={phantom}
          entryPoint={entryPoint}
          targetPoint={phantom.target.center}
          cannulaRadiusMm={params.cannulaRadiusMm}
          safetyMarginMm={params.safetyMarginMm}
          mode={mode}
          result={result}
          cameraPreset={cameraPreset}
          cameraResetNonce={cameraResetNonce}
          showLabels={showLabels}
          brainShiftVector={effectiveBrainShiftVector}
          brainShiftMeanMm={effectiveBrainShiftMeanMm}
          anatomyConfig={anatomyConfig}
          biomechResult={biomechResult}
          biomechPhysicsMask={biomechPhysicsMask}
          showShiftVectors={showShiftVectors}
          showGhostAura={showGhostAura}
          pathologyResult={pathologyResult}
          pathologyProgression={pathologyProgression}
          pathologyEdema={pathologyEdemaFactor}
          surgeryTimeline={surgeryTimeline}
          surgeryPhaseIndex={surgeryPhaseIndex}
          showSurgeryOverlay={showSurgeryOverlay}
          surgeryInterventionFraction={interventionFraction}
        />
      </div>

      {/* TOP-LEFT FLOATING CONTROL BAR */}
      <div className="pointer-events-none absolute left-2 right-2 top-2 z-20 flex flex-col gap-1.5 lg:left-3 lg:right-auto lg:top-3 lg:max-w-[calc(100vw-440px)] lg:gap-2">
        <div className="no-scrollbar pointer-events-auto flex items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-800/85 bg-slate-950/80 px-2 py-1.5 shadow-2xl backdrop-blur-md sm:flex-wrap sm:gap-2 sm:px-3 sm:py-2">
          {/* Brand title (links back to Judge Overview landing page) */}
          <Link
            href="/"
            title="Back to Judge Overview"
            className="mr-0.5 flex shrink-0 items-center gap-1.5 border-r border-slate-800 pr-2 transition hover:opacity-90 sm:mr-1 sm:gap-2 sm:pr-3"
          >
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-cyan-500/15 ring-1 ring-cyan-400/40 sm:h-7 sm:w-7">
              <Cpu className="h-3.5 w-3.5 text-cyan-400 sm:h-4 sm:w-4" />
            </div>
            <div className="hidden leading-tight sm:block">
              <div className="text-xs font-semibold tracking-tight text-white">
                SimForge
              </div>
              <div className="font-mono text-[10px] text-cyan-400">
                Neuro-Corridor
              </div>
            </div>
          </Link>

          {/* Phantom Selector */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-slate-800 sm:gap-1">
            {PHANTOMS.map((p) => {
              const active = p.id === phantomId;
              const shortLabel =
                p.id === "phantom-sylvian"
                  ? "Sylvian"
                  : p.id === "phantom-skullbase"
                    ? "Skull Base"
                    : "Ventricular";
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleSelectPhantom(p.id)}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[10.5px] font-medium transition sm:px-2.5 sm:text-[11px] ${
                    active
                      ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40"
                      : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
                  }`}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>

          {/* Mode Switch: Deterministic vs Stochastic Monte Carlo */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-slate-800 sm:gap-1">
            <button
              type="button"
              onClick={() => setMode("deterministic")}
              className={`flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[10.5px] font-medium transition sm:gap-1.5 sm:px-2.5 sm:text-[11px] ${
                mode === "deterministic"
                  ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40"
                  : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
              }`}
            >
              <Eye className="h-3 w-3 shrink-0" />
              <span className="sm:hidden">Det.</span>
              <span className="hidden sm:inline">Deterministic</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("stochastic")}
              className={`flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[10.5px] font-medium transition sm:gap-1.5 sm:px-2.5 sm:text-[11px] ${
                mode === "stochastic"
                  ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/40"
                  : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-200"
              }`}
            >
              <Activity className="h-3 w-3 shrink-0" />
              <span className="sm:hidden">10k MC</span>
              <span className="hidden sm:inline">
                Stochastic Monte Carlo ({params.numSamples.toLocaleString()} rays)
              </span>
            </button>
          </div>
        </div>

        {/* Second compact row: Camera Presets + Labels + Reset */}
        <div className="no-scrollbar pointer-events-auto flex items-center gap-1.5 overflow-x-auto sm:flex-wrap">
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-800/80 bg-slate-950/75 px-1.5 py-1 backdrop-blur-md sm:gap-1 sm:px-2">
            <Camera className="mr-0.5 h-3 w-3 shrink-0 text-slate-400 sm:mr-1 sm:h-3.5 sm:w-3.5" />
            {(
              [
                ["anterior", "Anterior"],
                ["lateral", "Lateral"],
                ["superior", "Superior"],
                ["corridor", "Corridor"],
                ...(pathologyId !== "none"
                  ? ([["lesion", "Lesion"]] as const)
                  : []),
                ...(showSurgeryOverlay || activeTab === "surgery"
                  ? ([["approach", "Approach"]] as const)
                  : []),
              ] as ReadonlyArray<readonly [CameraPreset, string]>
            ).map(([presetId, label]) => (
              <button
                key={presetId}
                type="button"
                onClick={() =>
                  presetId === "lesion"
                    ? handleFrameLesion()
                    : presetId === "approach"
                      ? handleFrameApproach()
                      : handleSelectCameraPreset(presetId)
                }
                className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-medium transition sm:px-2 sm:text-[11px] ${
                  cameraPreset === presetId
                    ? "bg-slate-800 text-white ring-1 ring-slate-600"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowLabels((s) => !s)}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[10.5px] font-medium backdrop-blur-md transition sm:gap-1.5 sm:px-2.5 sm:text-[11px] ${
              showLabels
                ? "border-cyan-500/40 bg-cyan-950/70 text-cyan-200"
                : "border-slate-800/80 bg-slate-950/75 text-slate-300 hover:bg-slate-900"
            }`}
          >
            <Tag className="h-3 w-3 shrink-0" />
            Labels
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handleResetNaive}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-800/80 bg-slate-950/75 px-2 py-1 text-[10.5px] font-medium text-slate-200 backdrop-blur-md transition hover:border-slate-700 hover:bg-slate-900 disabled:opacity-50 sm:gap-1.5 sm:px-2.5 sm:text-[11px]"
          >
            <RotateCcw className="h-3 w-3 shrink-0 text-amber-400" />
            <span className="sm:hidden">Reset</span>
            <span className="hidden sm:inline">Reset Naive Corridor</span>
          </button>
        </div>
      </div>

      {/* BOTTOM-LEFT COMPACT LIVE GEOMETRY READOUT */}
      <aside
        className={`pointer-events-auto absolute bottom-2 left-2 z-20 rounded-xl border border-slate-800/85 bg-slate-950/85 p-2.5 shadow-2xl backdrop-blur-md lg:bottom-3 lg:left-3 lg:w-[315px] lg:p-3 ${
          drawerOpen
            ? "hidden lg:block"
            : "right-[124px] sm:right-auto sm:w-[315px]"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 sm:text-[10px]">
              <span>
                {mode === "deterministic"
                  ? "Deterministic Line"
                  : "Stochastic Risk"}
              </span>
              {isSimulating && (
                <Loader2 className="h-3 w-3 animate-spin text-cyan-400" />
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
              <span
                data-testid="risk-percentage"
                className={`font-mono text-xl font-bold tracking-tight sm:text-2xl ${riskColors.text}`}
              >
                {result ? `${(displayedRiskProb * 100).toFixed(1)}%` : "—"}
              </span>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold sm:text-[10px] ${riskColors.badge}`}
              >
                {!result
                  ? "COMPUTING"
                  : displayedRiskProb < 0.01
                    ? "SAFE (<1%)"
                    : displayedRiskProb <= 0.15
                      ? "ELEVATED"
                      : "HIGH RISK"}
              </span>
              {scenarioPlan && (
                <span
                  title="Stages 3–5 Craniotomy & Ghost Physics plan score (independent of Stage 1 cannula Monte Carlo)"
                  className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-violet-200"
                >
                  Peri-Op {scenarioPlan.plannedMetrics.overallSafetyScore.toFixed(0)}/100
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-1">
            <div className="text-right font-mono text-[9.5px] text-slate-400 sm:text-[10px]">
              <div className="hidden lg:block">Worker</div>
              <div className="text-cyan-300">
                {result ? `${result.elapsedMs.toFixed(1)} ms` : "—"}
              </div>
              {workerRoundTripMs > 0 && (
                <div className="hidden text-[9px] text-slate-500 lg:block">
                  RTT {workerRoundTripMs.toFixed(0)} ms
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setHudExpanded((v) => !v)}
              className="flex items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900/80 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-300 lg:hidden"
            >
              <span>{hudExpanded ? "Hide" : "Details"}</span>
              {hudExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>

        {/* Hidden stochastic risk callout when in Deterministic mode */}
        {mode === "deterministic" &&
          result &&
          !result.deterministicCollision &&
          result.collisionProbTotal >= 0.05 && (
            <button
              type="button"
              onClick={() => setMode("stochastic")}
              className="mt-2 flex w-full items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-left text-[10.5px] text-rose-200 transition hover:bg-rose-500/20 sm:px-2.5 sm:py-1.5 sm:text-[11px]"
            >
              <span>
                Hidden Risk:{" "}
                <strong className="font-mono text-rose-300">
                  {(result.collisionProbTotal * 100).toFixed(1)}%
                </strong>
              </span>
              <span className="font-mono text-[10px] underline">Reveal →</span>
            </button>
          )}

        {/* Compact geometry KPI grid */}
        <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-slate-800/80 bg-slate-900/60 p-1.5 font-mono text-[10px] sm:mt-2.5 sm:gap-1.5 sm:p-2">
          <div>
            <div className="text-[8.5px] uppercase text-slate-400 sm:text-[9px]">
              {mode === "deterministic" ? "Det. Clear" : "P95 Dist"}
            </div>
            <div
              className={`mt-0.5 text-[11px] font-semibold sm:text-xs ${
                result &&
                (mode === "deterministic"
                  ? result.deterministicMinClearanceMm
                  : result.minDistanceP95Mm) > 0
                  ? "text-emerald-300"
                  : "text-rose-300"
              }`}
            >
              {result
                ? `${(mode === "deterministic"
                    ? result.deterministicMinClearanceMm
                    : result.minDistanceP95Mm
                  ).toFixed(1)} mm`
                : "—"}
            </div>
          </div>
          <div>
            <div className="text-[8.5px] uppercase text-slate-400 sm:text-[9px]">
              Path Len
            </div>
            <div className="mt-0.5 text-[11px] font-semibold text-slate-100 sm:text-xs">
              {result ? `${result.pathLengthMm.toFixed(1)} mm` : "—"}
            </div>
          </div>
          <div>
            <div className="text-[8.5px] uppercase text-slate-400 sm:text-[9px]">
              Factor
            </div>
            <div className="mt-0.5 truncate text-[10.5px] font-semibold text-amber-300 sm:text-[11px]">
              {result
                ? FAILURE_FACTOR_LABELS[result.dominantFailureFactor]
                : "—"}
            </div>
          </div>
        </div>

        {/* Per-structure risk breakdown (always open on desktop lg+, toggleable on mobile) */}
        <div className={`mt-2.5 ${hudExpanded ? "block" : "hidden lg:block"}`}>
          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
            <span className="font-medium uppercase tracking-wider">
              Per-Structure Breakdown
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              θ={spherical.thetaDeg.toFixed(1)}° φ={spherical.phiDeg.toFixed(1)}°
            </span>
          </div>
          <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
            {sortedStructureRisks.map(({ structure, prob }) => {
              const pct = prob * 100;
              return (
                <div
                  key={structure.id}
                  className="flex items-center gap-2 text-[10px]"
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${CATEGORY_DOT_CLASS[structure.category]}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-slate-300">
                    {structure.name.replace(/^Synthetic\s+/i, "")}
                  </span>
                  <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${CATEGORY_BAR_CLASS[structure.category]}`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                  <span
                    className={`w-10 text-right font-mono ${
                      pct >= 1 ? "font-semibold text-rose-300" : "text-slate-500"
                    }`}
                  >
                    {pct.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </aside>

      {/* MOBILE FLOATING CONTROLS PILL (shown only on < lg when bottom sheet is collapsed) */}
      {!drawerOpen && (
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open Controls Panel"
          className="pointer-events-auto absolute bottom-2 right-2 z-30 flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/50 bg-slate-950/90 px-3 py-2 text-xs font-semibold text-cyan-200 shadow-2xl backdrop-blur-md transition active:scale-95 lg:hidden"
        >
          <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
          <span>Controls</span>
        </button>
      )}

      {/* RIGHT FLOATING COLLAPSIBLE DRAWER (Desktop lg+) / BOTTOM SHEET (Mobile < lg) */}
      <div
        className={`pointer-events-none absolute z-30 flex items-start gap-2 ${
          drawerOpen
            ? "inset-x-2 bottom-2 top-auto max-h-[44dvh] lg:inset-x-auto lg:bottom-3 lg:right-3 lg:top-3 lg:max-h-none"
            : "bottom-3 right-3 top-3 hidden lg:flex"
        }`}
      >
        {/* Desktop Collapse / Expand toggle button */}
        <button
          type="button"
          onClick={() => setDrawerOpen((o) => !o)}
          title={drawerOpen ? "Collapse Control Drawer" : "Expand Control Drawer"}
          className="pointer-events-auto hidden h-9 w-9 items-center justify-center rounded-xl border border-slate-800/85 bg-slate-950/80 text-slate-200 shadow-lg backdrop-blur-md transition hover:border-cyan-500/50 hover:text-cyan-300 lg:flex"
        >
          {drawerOpen ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>

        {drawerOpen && (
          <aside className="pointer-events-auto flex max-h-[44dvh] w-full flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950/92 shadow-2xl backdrop-blur-md lg:max-h-full lg:w-[404px] lg:max-w-[calc(100vw-60px)] lg:bg-slate-950/82">
            {/* Mobile Bottom Sheet Compact Live Risk HUD + Close Bar */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/80 px-2.5 py-1.5 lg:hidden">
              <div className="flex min-w-0 items-center gap-1.5 font-mono text-[10.5px]">
                {isSimulating ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-cyan-400" />
                ) : (
                  <SlidersHorizontal className="h-3 w-3 shrink-0 text-cyan-400" />
                )}
                <span className="text-[9.5px] uppercase text-slate-400">
                  Risk
                </span>
                <span className={`font-bold ${riskColors.text}`}>
                  {result ? `${(displayedRiskProb * 100).toFixed(1)}%` : "—"}
                </span>
                <span
                  className={`rounded border px-1 py-0.2 text-[8.5px] font-semibold ${riskColors.badge}`}
                >
                  {!result
                    ? "..."
                    : displayedRiskProb < 0.01
                      ? "SAFE"
                      : displayedRiskProb <= 0.15
                        ? "ELEV"
                        : "HIGH"}
                </span>
                {result && (
                  <span className="hidden truncate text-[9.5px] text-slate-400 min-[360px]:inline">
                    P95 {result.minDistanceP95Mm.toFixed(1)}mm
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close Controls Panel"
                className="flex shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-800/80 px-2 py-0.5 text-[10.5px] font-medium text-slate-200 active:scale-95"
              >
                <X className="h-3 w-3" />
                <span>3D View</span>
              </button>
            </div>
            {/* Drawer Tab Header (6 crisp single-row stacked icon+label tabs) */}
            <div className="grid grid-cols-6 gap-0.5 border-b border-slate-800/90 bg-slate-900/50 p-1">
              <button
                type="button"
                onClick={() => handleSelectTab("physics")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "physics"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span>Physics</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab("anatomy")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "anatomy"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>Anatomy</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab("biomech")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "biomech"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Activity className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Biomech</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab("pathology")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "pathology"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Brain className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                <span>Pathology</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab("surgery")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "surgery"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Scissors className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Surgery</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab("gemini")}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[9.5px] font-medium leading-none tracking-tight whitespace-nowrap transition ${
                  activeTab === "gemini"
                    ? "bg-slate-800 text-white shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                <span>Gemini</span>
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
              {activeTab === "physics" ? (
                <>
                  {/* Phantom Summary */}
                  <div className="rounded-lg border border-slate-800/80 bg-slate-900/55 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">
                        {phantom.name}
                      </span>
                      <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300">
                        R={phantom.skullBoundary.radiusMm}mm
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      {phantom.subtitle}
                    </p>
                  </div>

                  {/* Entry Spherical Coordinates */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Layers className="h-3 w-3 text-cyan-400" />
                      Corridor Entry Angles
                    </div>
                    <SliderRow
                      id="slider-theta"
                      label="Polar Angle (θ — Superior → Lateral)"
                      value={spherical.thetaDeg}
                      min={5}
                      max={82}
                      step={0.5}
                      unit="°"
                      disabled={isBusy}
                      onChange={(thetaDeg) =>
                        setSpherical((prev) => ({ ...prev, thetaDeg }))
                      }
                    />
                    <SliderRow
                      id="slider-phi"
                      label="Azimuth Angle (φ — XZ Plane)"
                      value={spherical.phiDeg}
                      min={-180}
                      max={180}
                      step={1}
                      unit="°"
                      disabled={isBusy}
                      onChange={(phiDeg) =>
                        setSpherical((prev) => ({ ...prev, phiDeg }))
                      }
                    />
                  </div>

                  {/* Stochastic Perturbation Parameters */}
                  <div className="space-y-3 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Zap className="h-3 w-3 text-amber-400" />
                      Stochastic Perturbation Physics
                    </div>
                    <SliderRow
                      id="slider-brain-shift"
                      label="Brain Shift Mean (Gravity Drift)"
                      value={params.brainShiftMeanMm}
                      min={0}
                      max={15}
                      step={0.25}
                      unit=" mm"
                      disabled={isBusy}
                      onChange={(brainShiftMeanMm) =>
                        setParams((prev) => ({ ...prev, brainShiftMeanMm }))
                      }
                    />
                    <SliderRow
                      id="slider-sigma-entry"
                      label="Entry Registration Noise (σ_entry)"
                      value={params.sigmaEntryMm}
                      min={0}
                      max={6}
                      step={0.1}
                      unit=" mm"
                      disabled={isBusy}
                      onChange={(sigmaEntryMm) =>
                        setParams((prev) => ({ ...prev, sigmaEntryMm }))
                      }
                    />
                    <SliderRow
                      id="slider-sigma-angle"
                      label="Insertion Angular Noise (σ_angle)"
                      value={params.sigmaAngleDeg}
                      min={0}
                      max={5}
                      step={0.1}
                      unit="°"
                      disabled={isBusy}
                      onChange={(sigmaAngleDeg) =>
                        setParams((prev) => ({ ...prev, sigmaAngleDeg }))
                      }
                    />
                    <SliderRow
                      id="slider-safety-margin"
                      label="Safety Clearance Margin"
                      value={params.safetyMarginMm}
                      min={0}
                      max={8}
                      step={0.1}
                      unit=" mm"
                      disabled={isBusy}
                      onChange={(safetyMarginMm) =>
                        setParams((prev) => ({ ...prev, safetyMarginMm }))
                      }
                    />
                  </div>

                  {/* Live 3D Coordinate Readout & Legend */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3 font-mono text-[10px]">
                    <div className="flex justify-between text-slate-400">
                      <span>Entry XYZ:</span>
                      <span className="text-slate-200">
                        [{entryPoint.map((v) => v.toFixed(1)).join(", ")}] mm
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Target XYZ:</span>
                      <span className="text-emerald-300">
                        [
                        {phantom.target.center
                          .map((v) => v.toFixed(1))
                          .join(", ")}
                        ] mm
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[10px] text-slate-400">
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-rose-400" />
                        Vessel
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-sky-400" />
                        Tract
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-blue-400" />
                        Ventricle
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                        Target
                      </span>
                    </div>
                  </div>
                </>
              ) : activeTab === "anatomy" ? (
                <>
                  {/* Quick Anatomical Presets */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Eye className="h-3 w-3 text-rose-400" />
                        Quick Anatomical Presets
                      </span>
                      <span className="font-mono text-[9px] text-slate-500">
                        MNI152 · 16 layers
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {ANATOMY_PRESETS.map((preset) => {
                        const isActive = activeAnatomyPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleApplyAnatomyPreset(preset)}
                            className={`rounded-lg border px-2.5 py-2 text-left transition ${
                              isActive
                                ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-100 shadow"
                                : "border-slate-800/90 bg-slate-900/65 text-slate-200 hover:border-slate-700 hover:bg-slate-900"
                            }`}
                          >
                            <div className="text-[11px] font-semibold leading-tight">
                              {preset.label}
                            </div>
                            <div className="mt-0.5 text-[9px] leading-snug text-slate-400">
                              {preset.subtitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cortex Opacity Slider */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Cortical Surface Opacity
                      </span>
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                        {anatomyConfig.cortexOpacity <= 0.005
                          ? "Stripped"
                          : anatomyConfig.cortexOpacity >= 0.92
                            ? "Opaque PBR"
                            : "Translucent"}
                      </span>
                    </div>
                    <SliderRow
                      id="slider-cortex-opacity"
                      label="Cortex Opacity (Sulcal Depth PBR)"
                      value={Math.round(anatomyConfig.cortexOpacity * 100)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={handleCortexOpacityChange}
                    />
                  </div>

                  {/* Individual Layer Strip Toggles (12 MNI152 Layers + Parametric SDF Overlay) */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Layers className="h-3 w-3 text-cyan-400" />
                        Anatomical Layers
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setAnatomyConfig((prev) => ({
                            ...prev,
                            showMniAtlas: !prev.showMniAtlas,
                          }))
                        }
                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] transition ${
                          anatomyConfig.showMniAtlas
                            ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40"
                            : "bg-slate-900 text-slate-400 ring-1 ring-slate-700"
                        }`}
                      >
                        MNI Atlas: {anatomyConfig.showMniAtlas ? "ON" : "OFF"}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {ANATOMY_LAYER_META.map((layer) => {
                        const isOn = anatomyConfig.layers[layer.key];
                        const isGhostActive =
                          !isOn &&
                          layer.physicsBit !== undefined &&
                          (biomechPhysicsMask & layer.physicsBit) !== 0;
                        return (
                          <button
                            key={layer.key}
                            type="button"
                            onClick={() => handleToggleAnatomyLayer(layer.key)}
                            className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-[10px] font-medium transition ${
                              isOn
                                ? "border-slate-700 bg-slate-900/90 text-slate-100"
                                : isGhostActive
                                  ? "border-violet-500/40 bg-violet-950/30 text-violet-200 hover:border-violet-400/60"
                                  : "border-slate-800/70 bg-slate-950/50 text-slate-500 hover:border-slate-700 hover:text-slate-300"
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/20"
                              style={{
                                backgroundColor: layer.swatch,
                                opacity: isOn ? 1 : 0.28,
                              }}
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {layer.label}
                            </span>
                            {isGhostActive && (
                              <span className="shrink-0 rounded bg-violet-500/25 px-1 py-0.5 font-mono text-[8px] font-bold text-cyan-200">
                                GHOST
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Parametric SDF Overlay Toggle */}
                    <button
                      type="button"
                      onClick={() =>
                        setAnatomyConfig((prev) => ({
                          ...prev,
                          showParametricOverlay: !prev.showParametricOverlay,
                        }))
                      }
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        anatomyConfig.showParametricOverlay
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                          : "border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <span>Parametric SDF Overlay</span>
                      <span className="font-mono text-[10px]">
                        {anatomyConfig.showParametricOverlay ? "VISIBLE" : "HIDDEN"}
                      </span>
                    </button>
                  </div>

                  {/* 3-Axis Stereotactic Slicing (Clipping Planes) */}
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <Scissors className="h-3 w-3 text-amber-400" />
                        3-Axis Stereotactic Slicing
                      </span>
                      <div className="flex items-center gap-1">
                        {anatomyConfig.clipping.enabled && (
                          <button
                            type="button"
                            onClick={() =>
                              setAnatomyConfig((prev) => ({
                                ...prev,
                                clipping: {
                                  ...DEFAULT_CLIPPING_CONFIG,
                                  enabled: true,
                                },
                              }))
                            }
                            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:border-slate-600 hover:text-white"
                          >
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setAnatomyConfig((prev) => ({
                              ...prev,
                              clipping: {
                                ...prev.clipping,
                                enabled: !prev.clipping.enabled,
                              },
                            }))
                          }
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                            anatomyConfig.clipping.enabled
                              ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50"
                              : "bg-slate-900 text-slate-400 ring-1 ring-slate-700 hover:text-slate-200"
                          }`}
                        >
                          {anatomyConfig.clipping.enabled ? "ACTIVE" : "OFF"}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <SliderRow
                        id="slider-clip-sagittal"
                        label="Sagittal X (MNI Left → Right)"
                        value={anatomyConfig.clipping.sagittalX}
                        min={-80}
                        max={80}
                        step={1}
                        unit=" mm"
                        disabled={!anatomyConfig.clipping.enabled}
                        onChange={(sagittalX) =>
                          setAnatomyConfig((prev) => ({
                            ...prev,
                            clipping: { ...prev.clipping, sagittalX },
                          }))
                        }
                      />
                      <SliderRow
                        id="slider-clip-coronal"
                        label="Coronal Y (MNI Post → Ant)"
                        value={anatomyConfig.clipping.coronalY}
                        min={-110}
                        max={80}
                        step={1}
                        unit=" mm"
                        disabled={!anatomyConfig.clipping.enabled}
                        onChange={(coronalY) =>
                          setAnatomyConfig((prev) => ({
                            ...prev,
                            clipping: { ...prev.clipping, coronalY },
                          }))
                        }
                      />
                      <SliderRow
                        id="slider-clip-axial"
                        label="Axial Z (MNI Inf → Sup)"
                        value={anatomyConfig.clipping.axialZ}
                        min={-70}
                        max={90}
                        step={1}
                        unit=" mm"
                        disabled={!anatomyConfig.clipping.enabled}
                        onChange={(axialZ) =>
                          setAnatomyConfig((prev) => ({
                            ...prev,
                            clipping: { ...prev.clipping, axialZ },
                          }))
                        }
                      />
                    </div>
                  </div>

                  {/* Compact MNI152 Stereotactic Coordinates Readout */}
                  <div className="space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-900/55 p-2.5 font-mono text-[10px]">
                    <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-slate-400">
                      <span>MNI152 Stereotactic Coords</span>
                      <span className="text-slate-500">RAS (+X R, +Y A, +Z S)</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Entry MNI [X, Y, Z]:</span>
                      <span className="text-cyan-200">
                        [{entryMni.map((v) => v.toFixed(1)).join(", ")}] mm
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Target MNI [X, Y, Z]:</span>
                      <span className="text-emerald-300">
                        [{targetMni.map((v) => v.toFixed(1)).join(", ")}] mm
                      </span>
                    </div>
                  </div>
                </>
              ) : activeTab === "biomech" ? (
                <>
                  {geminiScenarioCopilotCard}
                  {/* 1. Couple Biomech -> Corridor Shift Toggle */}
                  <div className="space-y-1.5 rounded-lg border border-slate-800/90 bg-slate-900/60 p-2.5">
                    <button
                      type="button"
                      onClick={() => setCoupleBiomechToCorridor((c) => !c)}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition ${
                        coupleBiomechToCorridor
                          ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100 shadow"
                          : "border-slate-700/80 bg-slate-950/70 text-slate-200 hover:border-slate-600"
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Link2
                          className={`h-3.5 w-3.5 ${
                            coupleBiomechToCorridor
                              ? "text-cyan-300"
                              : "text-slate-400"
                          }`}
                        />
                        Couple Biomech → Corridor Shift
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                          coupleBiomechToCorridor
                            ? "bg-cyan-400/25 text-cyan-200"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {coupleBiomechToCorridor ? "COUPLED" : "OFF"}
                      </span>
                    </button>
                    <p className="text-[10px] leading-snug text-slate-400">
                      {coupleBiomechToCorridor
                        ? `Live XPBD gravity [${biomechResult.gravityVector.map((v) => v.toFixed(2)).join(", ")}] & ${biomechResult.meanDisplacementMm.toFixed(2)} mm shift driving 10,000-ray Monte Carlo.`
                        : "OFF preserves V1 Sylvian baseline. Toggle ON to feed live XPBD gravity & displacement into the corridor solver."}
                    </p>
                  </div>

                  {/* 2. Head Orientation Presets (6 Surgical Positions) */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Activity className="h-3 w-3 text-amber-400" />
                        Surgical Head Orientation
                      </span>
                      <span className="font-mono text-[9px] text-amber-300">
                        g=[{biomechResult.gravityVector.map((v) => v.toFixed(1)).join(",")}]
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {SURGICAL_HEAD_POSITIONS.map((preset) => {
                        const isActive =
                          Math.abs(headPitchDeg - preset.headPitchDeg) < 0.5 &&
                          Math.abs(headRollDeg - preset.headRollDeg) < 0.5;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setHeadPitchDeg(preset.headPitchDeg);
                              setHeadRollDeg(preset.headRollDeg);
                            }}
                            className={`rounded-lg border px-2 py-1.5 text-left transition ${
                              isActive
                                ? "border-amber-400/55 bg-amber-500/15 text-amber-100 shadow"
                                : "border-slate-800/90 bg-slate-900/65 text-slate-200 hover:border-slate-700 hover:bg-slate-900"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold">
                              <span className="truncate">
                                {SHORT_POSITION_LABELS[preset.id]}
                              </span>
                              <span className="shrink-0 font-mono text-[9px] text-slate-400">
                                {preset.headPitchDeg}°/{preset.headRollDeg}°
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3. Pitch / Roll / CSF Drainage / Stiffness Sliders + 3D Overlays */}
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <SliderRow
                      id="slider-head-pitch"
                      label="Head Pitch (Supine 0° → Sitting 90°)"
                      value={headPitchDeg}
                      min={-90}
                      max={90}
                      step={1}
                      unit="°"
                      onChange={setHeadPitchDeg}
                    />
                    <SliderRow
                      id="slider-head-roll"
                      label="Head Roll (Left -90° / Right +90° / Prone 180°)"
                      value={headRollDeg}
                      min={-180}
                      max={180}
                      step={1}
                      unit="°"
                      onChange={setHeadRollDeg}
                    />
                    <SliderRow
                      id="slider-csf-drain"
                      label="CSF Drainage (Buoyancy Loss)"
                      value={Math.round(csfDrainageFraction * 100)}
                      min={0}
                      max={50}
                      step={1}
                      unit="%"
                      onChange={(pct) => setCsfDrainageFraction(pct / 100)}
                    />
                    <SliderRow
                      id="slider-parenchyma-stiffness"
                      label="Parenchyma Stiffness"
                      value={parenchymaStiffnessKpa}
                      min={0.8}
                      max={4.0}
                      step={0.1}
                      unit=" kPa"
                      onChange={setParenchymaStiffnessKpa}
                    />

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          shiftVectorsUserTouchedRef.current = true;
                          setShowShiftVectors((s) => !s);
                        }}
                        className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-[10px] font-medium transition ${
                          showShiftVectors
                            ? "border-amber-400/50 bg-amber-500/15 text-amber-100"
                            : "border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <span>3D Shift Vectors</span>
                        <span className="font-mono text-[9px]">
                          {showShiftVectors ? "ON" : "OFF"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowGhostAura((s) => !s)}
                        className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-[10px] font-medium transition ${
                          showGhostAura
                            ? "border-violet-400/50 bg-violet-500/15 text-violet-100"
                            : "border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <span>Ghost Aura</span>
                        <span className="font-mono text-[9px]">
                          {showGhostAura ? "ON" : "OFF"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* 4. Visual Strip vs. Ghost Physics Control Table */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Ghost className="h-3 w-3 text-violet-400" />
                        Visual Strip vs. Ghost Physics
                      </span>
                      <span className="font-mono text-[9px] text-slate-500">
                        mask 0x{biomechPhysicsMask.toString(16).padStart(2, "0")}
                      </span>
                    </div>

                    {/* 1-Click Demo Presets */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={handleDemoGhostSkull}
                        className="rounded-lg border border-violet-500/45 bg-gradient-to-r from-violet-600/25 to-cyan-600/25 px-2 py-1.5 text-left text-[10px] font-semibold text-violet-100 transition hover:from-violet-500/35 hover:to-cyan-500/35"
                      >
                        <div>Demo Ghost Skull</div>
                        <div className="text-[9px] font-normal text-cyan-200/85">
                          Hide skull · Vault phys ON
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCompareSkullPhysicsOff}
                        className={`rounded-lg border px-2 py-1.5 text-left text-[10px] font-semibold transition ${
                          !skullPhysicsOn
                            ? "border-rose-400/60 bg-rose-500/20 text-rose-100"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                        }`}
                      >
                        <div>
                          {skullPhysicsOn
                            ? "Compare Skull Phys OFF"
                            : "Skull Phys OFF (Restore)"}
                        </div>
                        <div className="font-mono text-[9px] font-normal opacity-85">
                          {skullPhysicsOn
                            ? "See ~2.41× sag release"
                            : `Active: ${skullSagRatio.toFixed(2)}× sag`}
                        </div>
                      </button>
                    </div>

                    {/* 5 Structural Domains Table */}
                    <div className="space-y-1">
                      {GHOST_PHYSICS_DOMAINS.map((domain) => {
                        const isVisualOn = domain.layerKeys.some(
                          (k) => anatomyConfig.layers[k],
                        );
                        const isPhysOn =
                          (biomechPhysicsMask & domain.physicsBit) !== 0;
                        const isGhost = !isVisualOn && isPhysOn;

                        return (
                          <div
                            key={domain.id}
                            className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[10px] transition ${
                              isGhost
                                ? "border-violet-400/45 bg-violet-950/35"
                                : !isPhysOn
                                  ? "border-amber-500/35 bg-amber-950/20"
                                  : "border-slate-800/85 bg-slate-900/65"
                            }`}
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/25"
                              style={{
                                backgroundColor: domain.swatch,
                                opacity: isVisualOn ? 1 : 0.3,
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-slate-100">
                                {domain.label}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1">
                                {isGhost && (
                                  <span className="rounded bg-gradient-to-r from-violet-500/35 to-cyan-500/35 px-1 py-0.2 font-mono text-[8px] font-bold tracking-wider text-cyan-200 ring-1 ring-cyan-400/40">
                                    GHOST
                                  </span>
                                )}
                                {!isPhysOn && (
                                  <span className="rounded bg-amber-500/25 px-1 py-0.2 font-mono text-[8px] font-bold tracking-wider text-amber-200 ring-1 ring-amber-400/40">
                                    REMOVED
                                  </span>
                                )}
                                {isVisualOn && isPhysOn && (
                                  <span className="font-mono text-[8px] text-slate-500">
                                    VISIBLE + ACTIVE
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Visual Strip / Show Toggle */}
                            <button
                              type="button"
                              title={
                                isVisualOn
                                  ? "Strip visually (keep physics independent)"
                                  : "Show structure visually"
                              }
                              onClick={() =>
                                handleToggleDomainVisual(domain.layerKeys)
                              }
                              className={`flex items-center gap-1 rounded border px-1.5 py-1 font-mono text-[9px] font-medium transition ${
                                isVisualOn
                                  ? "border-slate-700 bg-slate-800/90 text-slate-200 hover:border-slate-600"
                                  : "border-slate-800 bg-slate-950/80 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                              }`}
                            >
                              {isVisualOn ? (
                                <Eye className="h-2.5 w-2.5 text-cyan-300" />
                              ) : (
                                <EyeOff className="h-2.5 w-2.5 text-slate-500" />
                              )}
                              <span>{isVisualOn ? "Show" : "Strip"}</span>
                            </button>

                            {/* Mechanical Physics ON / OFF Toggle */}
                            <button
                              type="button"
                              title={
                                isPhysOn
                                  ? "Disable mechanical constraint in XPBD solver"
                                  : "Enable mechanical constraint in XPBD solver"
                              }
                              onClick={() =>
                                handleTogglePhysicsBit(domain.physicsBit)
                              }
                              className={`flex items-center gap-1 rounded border px-1.5 py-1 font-mono text-[9px] font-semibold transition ${
                                isPhysOn
                                  ? "border-cyan-500/45 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
                                  : "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                              }`}
                            >
                              <Magnet className="h-2.5 w-2.5" />
                              <span>{isPhysOn ? "ON" : "OFF"}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 5. Live Biomechanical Risk Readout */}
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Monro-Kellie Risk Telemetry</span>
                      <span className="font-mono text-[9px] text-slate-500">
                        36-node XPBD
                      </span>
                    </div>

                    {/* Top KPI Grid */}
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="text-[9px] uppercase text-slate-400">
                          Bulk Shift (X, Y, Z)
                        </div>
                        <div className="mt-0.5 text-[11px] font-semibold text-cyan-200">
                          [
                          {biomechResult.bulkShiftVectorMm
                            .map((v) => v.toFixed(1))
                            .join(", ")}
                          ] mm
                        </div>
                      </div>
                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="text-[9px] uppercase text-slate-400">
                          Mean / Max Disp
                        </div>
                        <div className="mt-0.5 text-[11px] font-semibold text-amber-200">
                          {biomechResult.meanDisplacementMm.toFixed(2)} /{" "}
                          {biomechResult.maxDisplacementMm.toFixed(2)} mm
                        </div>
                      </div>
                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="text-[9px] uppercase text-slate-400">
                          MK Compliance
                        </div>
                        <div
                          className={`mt-0.5 text-[11px] font-semibold ${
                            biomechResult.monroKellieComplianceIndex >= 60
                              ? "text-emerald-300"
                              : biomechResult.monroKellieComplianceIndex >= 35
                                ? "text-amber-300"
                                : "text-rose-300"
                          }`}
                        >
                          {biomechResult.monroKellieComplianceIndex.toFixed(0)} / 100
                        </div>
                      </div>
                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="text-[9px] uppercase text-slate-400">
                          Cistern Effacement
                        </div>
                        <div
                          className={`mt-0.5 text-[11px] font-semibold ${
                            biomechRiskTone(biomechResult.csfCisternEffacementPct)
                              .text
                          }`}
                        >
                          {biomechResult.csfCisternEffacementPct.toFixed(0)}%
                        </div>
                      </div>
                    </div>

                    {/* Herniation Risk Bars */}
                    <div className="space-y-2 rounded-lg border border-slate-800/85 bg-slate-900/55 p-2.5">
                      {(
                        [
                          {
                            label: "Subfalcine (Midline)",
                            metric: `${biomechResult.midlineShiftMm.toFixed(2)} mm`,
                            pct: biomechResult.subfalcineRiskPct,
                          },
                          {
                            label: "Uncal Notch",
                            metric: `${biomechResult.uncalNotchClearanceMm.toFixed(2)} mm clr`,
                            pct: biomechResult.uncalRiskPct,
                          },
                          {
                            label: "Tonsillar / Foramen Mag.",
                            metric: `${biomechResult.tonsillarDescentMm.toFixed(2)} mm`,
                            pct: biomechResult.tonsillarRiskPct,
                          },
                        ] as const
                      ).map((bar) => {
                        const tone = biomechRiskTone(bar.pct);
                        return (
                          <div key={bar.label} className="space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-slate-300">{bar.label}</span>
                              <span className={`font-mono font-semibold ${tone.text}`}>
                                {bar.metric} · {bar.pct.toFixed(0)}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                              <div
                                className={`h-full rounded-full transition-all duration-150 ${tone.bar}`}
                                style={{ width: `${clamp(bar.pct, 0, 100)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Vascular Kink & Cranial Nerve Strain */}
                    <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] uppercase text-slate-400">
                            Vascular Kink
                          </span>
                          <span
                            className={`font-mono font-semibold ${
                              biomechRiskTone(biomechResult.vesselOcclusionRiskPct)
                                .text
                            }`}
                          >
                            {biomechResult.maxVascularKinkDeg.toFixed(1)}°
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[9px] text-slate-400">
                          Occlusion risk:{" "}
                          <span className="text-slate-200">
                            {biomechResult.vesselOcclusionRiskPct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[9px] text-rose-300">
                          {biomechResult.mostStrainedVesselLabel}
                        </div>
                      </div>

                      <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] uppercase text-slate-400">
                            Nerve Strain
                          </span>
                          <span
                            className={`font-mono font-semibold ${
                              biomechRiskTone(biomechResult.maxNerveStrainPct * 4)
                                .text
                            }`}
                          >
                            {biomechResult.maxNerveStrainPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[9px] text-slate-400">
                          Peak cranial nerve
                        </div>
                        <div className="mt-0.5 truncate text-[9px] text-yellow-200">
                          {biomechResult.mostStrainedNerveLabel}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 6. 6-Position Angle-Sweep Predictor Table */}
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>6-Position Angle-Sweep Predictor</span>
                      <span className="font-mono text-[9px] text-slate-500">
                        Click row
                      </span>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-slate-800/90 bg-slate-900/60">
                      <table className="w-full border-collapse text-left font-mono text-[9px]">
                        <thead>
                          <tr className="border-b border-slate-800 bg-slate-950/70 text-[8px] uppercase text-slate-400">
                            <th className="px-1.5 py-1.5 font-semibold">Pos</th>
                            <th className="px-1 py-1.5 text-right font-semibold">
                              Mid
                            </th>
                            <th className="px-1 py-1.5 text-right font-semibold">
                              Uncal
                            </th>
                            <th className="px-1 py-1.5 text-right font-semibold">
                              Tons
                            </th>
                            <th className="px-1 py-1.5 text-right font-semibold">
                              Vasc
                            </th>
                            <th className="px-1.5 py-1.5 text-right font-semibold">
                              CN
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {positionSweep.map(({ preset, result: r }) => {
                            const isActive =
                              Math.abs(headPitchDeg - preset.headPitchDeg) < 0.5 &&
                              Math.abs(headRollDeg - preset.headRollDeg) < 0.5;
                            return (
                              <tr
                                key={preset.id}
                                onClick={() => {
                                  setHeadPitchDeg(preset.headPitchDeg);
                                  setHeadRollDeg(preset.headRollDeg);
                                }}
                                className={`cursor-pointer border-t border-slate-800/60 transition ${
                                  isActive
                                    ? "bg-amber-500/15 text-amber-100"
                                    : "text-slate-300 hover:bg-slate-800/60"
                                }`}
                              >
                                <td className="px-1.5 py-1 font-sans text-[10px] font-medium">
                                  {SHORT_POSITION_LABELS[preset.id]}
                                </td>
                                <td
                                  className={`px-1 py-1 text-right ${
                                    biomechRiskTone(r.subfalcineRiskPct).text
                                  }`}
                                >
                                  {r.midlineShiftMm.toFixed(1)}
                                </td>
                                <td
                                  className={`px-1 py-1 text-right ${
                                    biomechRiskTone(r.uncalRiskPct).text
                                  }`}
                                >
                                  {r.uncalRiskPct.toFixed(0)}%
                                </td>
                                <td
                                  className={`px-1 py-1 text-right ${
                                    biomechRiskTone(r.tonsillarRiskPct).text
                                  }`}
                                >
                                  {r.tonsillarDescentMm.toFixed(1)}
                                </td>
                                <td
                                  className={`px-1 py-1 text-right ${
                                    biomechRiskTone(r.vesselOcclusionRiskPct).text
                                  }`}
                                >
                                  {r.maxVascularKinkDeg.toFixed(0)}°
                                </td>
                                <td
                                  className={`px-1.5 py-1 text-right ${
                                    biomechRiskTone(r.maxNerveStrainPct * 4).text
                                  }`}
                                >
                                  {r.maxNerveStrainPct.toFixed(1)}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : activeTab === "pathology" ? (
                <>
                  {geminiScenarioCopilotCard}
                  {/* 1. 5-Mode Selector Cards + Frame Lesion Camera Button */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <Brain className="h-3 w-3 text-fuchsia-400" />
                        Neuropathology Mode ({PATHOLOGY_CATALOG.length})
                      </span>
                      <button
                        type="button"
                        disabled={pathologyId === "none"}
                        onClick={handleFrameLesion}
                        className="flex items-center gap-1 rounded-md border border-fuchsia-400/50 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-200 transition hover:bg-fuchsia-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Crosshair className="h-3 w-3" />
                        Frame Lesion
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {PATHOLOGY_SELECTOR_CARDS.map((card, idx) => {
                        const isActive = pathologyId === card.id;
                        const spanFull = idx === 0;
                        return (
                          <button
                            key={card.id}
                            type="button"
                            onClick={() => handleSelectPathology(card.id)}
                            className={`rounded-lg border px-2 py-1.5 text-left transition ${
                              spanFull ? "col-span-2" : ""
                            } ${
                              isActive
                                ? "border-fuchsia-400/60 bg-fuchsia-500/15 text-fuchsia-100 shadow"
                                : "border-slate-800/90 bg-slate-900/65 text-slate-200 hover:border-slate-700 hover:bg-slate-900"
                            }`}
                          >
                            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold leading-tight">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/25"
                                style={{ backgroundColor: card.accent }}
                              />
                              <span className="truncate">{card.label}</span>
                            </div>
                            <div className="mt-0.5 truncate pl-3.5 text-[9px] text-slate-400">
                              {card.subtitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Quick Homeostasis A/B Comparison Buttons */}
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Langfitt Knee A/B Flip</span>
                      <span className="font-mono text-[9px] text-slate-500">
                        Same mass · Δt flip
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleApplyHomeostasisAB("chronic")}
                        className={`rounded-lg border px-2 py-1.5 text-left text-[10px] font-semibold transition ${
                          pathologyId !== "none" &&
                          pathologyChronicityMonths >= 42
                            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                            : "border-emerald-500/35 bg-emerald-950/25 text-emerald-200 hover:bg-emerald-500/20"
                        }`}
                      >
                        <div>Chronic Compensated (48m)</div>
                        <div className="text-[9px] font-normal text-emerald-300/80">
                          High CSF/venous buffering
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApplyHomeostasisAB("acute")}
                        className={`rounded-lg border px-2 py-1.5 text-left text-[10px] font-semibold transition ${
                          pathologyId !== "none" &&
                          pathologyChronicityMonths <= 4
                            ? "border-rose-400/60 bg-rose-500/20 text-rose-100"
                            : "border-rose-500/35 bg-rose-950/25 text-rose-200 hover:bg-rose-500/20"
                        }`}
                      >
                        <div>Acute Decompensating (2m)</div>
                        <div className="text-[9px] font-normal text-rose-300/80">
                          Steep elastance · ICP spike
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* 3. Interactive Pathology & Hemodynamic Sliders */}
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <SliderRow
                      id="slider-pathology-progression"
                      label="Progression / Growth"
                      value={Math.round(pathologyProgression * 100)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      disabled={pathologyId === "none"}
                      onChange={(pct) => setPathologyProgression(pct / 100)}
                    />
                    <SliderRow
                      id="slider-pathology-chronicity"
                      label="Chronicity (Adaptation Window)"
                      value={pathologyChronicityMonths}
                      min={1}
                      max={60}
                      step={1}
                      unit=" mo"
                      disabled={pathologyId === "none"}
                      onChange={setPathologyChronicityMonths}
                    />
                    <SliderRow
                      id="slider-pathology-edema"
                      label="Perilesional Edema"
                      value={Math.round(pathologyEdemaFactor * 100)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      disabled={pathologyId === "none"}
                      onChange={(pct) => setPathologyEdemaFactor(pct / 100)}
                    />
                    <SliderRow
                      id="slider-pathology-map"
                      label="Mean Arterial Pressure (MAP)"
                      value={pathologyMapMmHg}
                      min={65}
                      max={120}
                      step={1}
                      unit=" mmHg"
                      onChange={setPathologyMapMmHg}
                    />
                  </div>

                  {/* 4. Interactive SVG Langfitt Pressure-Volume Compliance Curve */}
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Langfitt Pressure-Volume Curve</span>
                      <span className="font-mono text-[9px] text-cyan-300">
                        E={pathologyResult.elastancePerMl.toFixed(3)} /mL
                      </span>
                    </div>
                    <LangfittCurveSvg result={pathologyResult} />
                  </div>

                  {/* 5. Homeostasis Status Badge & Monro-Kellie Volume Budget */}
                  {(() => {
                    const tone = homeostasisTone(
                      pathologyResult.homeostasisState,
                    );
                    const totalLoad = pathologyResult.totalVolumeLoadMl;
                    const budgetDenom = Math.max(0.01, totalLoad);
                    const csfPct =
                      totalLoad > 0.01
                        ? (pathologyResult.csfCompensatedMl / budgetDenom) * 100
                        : 0;
                    const venPct =
                      totalLoad > 0.01
                        ? (pathologyResult.venousCompensatedMl / budgetDenom) *
                          100
                        : 0;
                    const uncompPct =
                      totalLoad > 0.01
                        ? (pathologyResult.uncompensatedVolumeMl /
                            budgetDenom) *
                          100
                        : 0;

                    return (
                      <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Monro-Kellie Homeostasis
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${tone.pill}`}
                          >
                            {pathologyResult.homeostasisState}
                          </span>
                        </div>

                        {/* 4-KPI Homeostasis Row */}
                        <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              ICP
                            </div>
                            <div className={`mt-0.5 text-[11px] font-bold ${tone.text}`}>
                              {pathologyResult.equilibriumIcpMmHg.toFixed(1)}
                            </div>
                            <div className="text-[8px] text-slate-500">mmHg</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              CPP
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                pathologyResult.cppMmHg >= 65
                                  ? "text-emerald-300"
                                  : pathologyResult.cppMmHg >= 50
                                    ? "text-amber-300"
                                    : "text-rose-300"
                              }`}
                            >
                              {pathologyResult.cppMmHg.toFixed(0)}
                            </div>
                            <div className="text-[8px] text-slate-500">mmHg</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              Reserve
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                pathologyResult.complianceReservePct >= 45
                                  ? "text-emerald-300"
                                  : pathologyResult.complianceReservePct >= 20
                                    ? "text-amber-300"
                                    : "text-rose-300"
                              }`}
                            >
                              {pathologyResult.complianceReservePct.toFixed(0)}%
                            </div>
                            <div className="text-[8px] text-slate-500">Compl</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              CVR
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                pathologyResult.cerebrovascularReservePct >= 45
                                  ? "text-cyan-300"
                                  : pathologyResult.cerebrovascularReservePct >=
                                      20
                                    ? "text-amber-300"
                                    : "text-rose-300"
                              }`}
                            >
                              {pathologyResult.cerebrovascularReservePct.toFixed(
                                0,
                              )}
                              %
                            </div>
                            <div className="text-[8px] text-slate-500">Vasc</div>
                          </div>
                        </div>

                        {/* Stacked Monro-Kellie Volume Budget Bar */}
                        <div className="space-y-1.5 rounded-lg border border-slate-800/85 bg-slate-900/55 p-2">
                          <div className="flex items-center justify-between font-mono text-[9.5px]">
                            <span className="text-slate-300">
                              Volume Budget (ΔV)
                            </span>
                            <span className="font-semibold text-cyan-200">
                              {totalLoad.toFixed(1)} mL total
                            </span>
                          </div>
                          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                            {csfPct > 0 && (
                              <div
                                className="h-full bg-sky-400 transition-all duration-150"
                                style={{ width: `${csfPct}%` }}
                                title={`CSF Displaced: ${pathologyResult.csfCompensatedMl.toFixed(1)} mL`}
                              />
                            )}
                            {venPct > 0 && (
                              <div
                                className="h-full bg-indigo-400 transition-all duration-150"
                                style={{ width: `${venPct}%` }}
                                title={`Venous Capacitance: ${pathologyResult.venousCompensatedMl.toFixed(1)} mL`}
                              />
                            )}
                            {uncompPct > 0 && (
                              <div
                                className="h-full bg-rose-500 transition-all duration-150"
                                style={{ width: `${uncompPct}%` }}
                                title={`Uncompensated Load: ${pathologyResult.uncompensatedVolumeMl.toFixed(1)} mL`}
                              />
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1 font-mono text-[9px]">
                            <div className="flex items-center gap-1 text-sky-300">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                              <span className="truncate">
                                CSF {pathologyResult.csfCompensatedMl.toFixed(1)}
                                mL
                              </span>
                            </div>
                            <div className="flex items-center gap-1 text-indigo-300">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                              <span className="truncate">
                                Ven{" "}
                                {pathologyResult.venousCompensatedMl.toFixed(1)}
                                mL
                              </span>
                            </div>
                            <div className="flex items-center gap-1 text-rose-300">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                              <span className="truncate">
                                Unc{" "}
                                {pathologyResult.uncompensatedVolumeMl.toFixed(
                                  1,
                                )}
                                mL
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Pathology-Specific Callout Grid */}
                        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                          {pathologyResult.pathologyId ===
                          "tuberculum_meningioma" ? (
                            <>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Chiasm Elevation
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-amber-300">
                                  ↑{" "}
                                  {pathologyResult.opticChiasmElevationMm.toFixed(
                                    1,
                                  )}{" "}
                                  mm
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  ACA Displacement
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-fuchsia-300">
                                  {pathologyResult.vascularDisplacementMm.toFixed(
                                    1,
                                  )}{" "}
                                  mm
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Tumor Vol / Ø
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-slate-100">
                                  {pathologyResult.lesionVolumeMl.toFixed(1)}mL ·{" "}
                                  {(pathologyResult.lesionRadiusMm * 2).toFixed(
                                    1,
                                  )}
                                  mm
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Vasogenic Edema
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-sky-300">
                                  {pathologyResult.edemaVolumeMl.toFixed(1)} mL
                                </div>
                              </div>
                            </>
                          ) : pathologyResult.pathologyId ===
                            "intraventricular_tumor" ? (
                            <>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Monro Obstruction
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-rose-300">
                                  {pathologyResult.monroObstructionPct.toFixed(
                                    0,
                                  )}
                                  %
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Ventricle Scale
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-sky-300">
                                  {pathologyResult.ventricularScaleFactor.toFixed(
                                    2,
                                  )}
                                  ×
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Hydrocephalus Vol
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-cyan-300">
                                  {pathologyResult.hydrocephalusVolumeMl.toFixed(
                                    1,
                                  )}{" "}
                                  mL
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Added Midline Shift
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-amber-300">
                                  +
                                  {pathologyResult.midlineShiftAddedMm.toFixed(
                                    1,
                                  )}{" "}
                                  mm
                                </div>
                              </div>
                            </>
                          ) : pathologyResult.pathologyId ===
                            "acoma_aneurysm" ? (
                            <>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Dome / Neck
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-rose-300">
                                  {pathologyResult.aneurysmDomeDiameterMm.toFixed(
                                    1,
                                  )}{" "}
                                  / {pathologyResult.aneurysmNeckMm.toFixed(1)}mm
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Aspect Ratio
                                </div>
                                <div
                                  className={`mt-0.5 text-[11px] font-semibold ${
                                    pathologyResult.aneurysmAspectRatio > 2.2
                                      ? "text-rose-300"
                                      : pathologyResult.aneurysmAspectRatio >
                                          1.6
                                        ? "text-amber-300"
                                        : "text-emerald-300"
                                  }`}
                                >
                                  {pathologyResult.aneurysmAspectRatio.toFixed(
                                    2,
                                  )}
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Laplace Wall Stress
                                </div>
                                <div
                                  className={`mt-0.5 text-[11px] font-semibold ${
                                    pathologyResult.aneurysmWallStressKpa > 300
                                      ? "text-rose-300"
                                      : pathologyResult.aneurysmWallStressKpa >
                                          150
                                        ? "text-amber-300"
                                        : "text-emerald-300"
                                  }`}
                                >
                                  {pathologyResult.aneurysmWallStressKpa.toFixed(
                                    0,
                                  )}{" "}
                                  kPa
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Chiasm / ACA Disp
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-slate-200">
                                  {pathologyResult.opticChiasmElevationMm.toFixed(
                                    1,
                                  )}{" "}
                                  /{" "}
                                  {pathologyResult.vascularDisplacementMm.toFixed(
                                    1,
                                  )}
                                  mm
                                </div>
                              </div>
                            </>
                          ) : pathologyResult.pathologyId ===
                            "moyamoya_vasculopathy" ? (
                            <>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  ICA Stenosis
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-rose-300">
                                  {pathologyResult.stenosisPct.toFixed(0)}%
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Collateral Recruit
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-amber-300">
                                  {pathologyResult.collateralRecruitmentPct.toFixed(
                                    0,
                                  )}
                                  %
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Poiseuille r⁴ Flow
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-cyan-300">
                                  {(
                                    pathologyResult.poiseuilleConductance * 100
                                  ).toFixed(1)}
                                  %
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Ischemic Edema
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-sky-300">
                                  {pathologyResult.edemaVolumeMl.toFixed(1)} mL
                                </div>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  CSF Buffer Cap
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-sky-300">
                                  {pathologyResult.capCsfMl.toFixed(1)} mL
                                </div>
                              </div>
                              <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-2">
                                <div className="text-[8.5px] uppercase text-slate-400">
                                  Venous Buffer Cap
                                </div>
                                <div className="mt-0.5 text-[11px] font-semibold text-indigo-300">
                                  {pathologyResult.capVenMl.toFixed(1)} mL
                                </div>
                              </div>
                            </>
                          )}
                        </div>

                        {/* Homeostasis Summary */}
                        <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5 text-[10.5px] leading-relaxed text-slate-300">
                          {pathologySummary}
                        </div>
                      </div>
                    );
                  })()}
                </>
              ) : activeTab === "surgery" ? (
                <>
                  {geminiScenarioCopilotCard}
                  {/* 1. 4 Craniotomy Approach Selector Cards + Frame Approach & 3D Overlay Toggle */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <Scissors className="h-3 w-3 text-emerald-400" />
                        Craniotomy Approach
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={handleFrameApproach}
                          className="flex items-center gap-1 rounded-md border border-cyan-400/50 bg-cyan-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                        >
                          <Crosshair className="h-3 w-3" />
                          Frame Approach
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSurgeryOverlay((v) => !v)}
                          className={`rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-semibold transition ${
                            showSurgeryOverlay
                              ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                              : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          3D {showSurgeryOverlay ? "ON" : "OFF"}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {SURGICAL_APPROACH_CATALOG.map((entry) => {
                        const isActive = surgeryApproachId === entry.id;
                        const depthMm = euclideanDist3(
                          entry.flapCenterSim3d,
                          surgeryTimeline.corridorTargetSim3d,
                        );
                        const isRecommended =
                          pathologyId === "none"
                            ? entry.id === "pterional"
                            : entry.recommendedForPathologies.includes(
                                pathologyId,
                              );
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() =>
                              handleSelectSurgeryApproach(entry.id)
                            }
                            className={`rounded-lg border px-2 py-1.5 text-left transition ${
                              isActive
                                ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-50 shadow"
                                : "border-slate-800/90 bg-slate-900/65 text-slate-200 hover:border-slate-700 hover:bg-slate-900"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-[10.5px] font-semibold leading-tight">
                                {SURGERY_APPROACH_CARD_LABELS[entry.id]}
                              </span>
                              {isRecommended && (
                                <span className="shrink-0 rounded bg-emerald-500/25 px-1 py-0.5 font-mono text-[8px] font-bold tracking-wider text-emerald-300 ring-1 ring-emerald-400/40">
                                  REC
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-slate-400">
                              <span>{entry.flapAreaCm2.toFixed(1)} cm²</span>
                              <span className="text-cyan-300/90">
                                Depth {depthMm.toFixed(0)} mm
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Interactive 6-Phase Perioperative Timeline Stepper */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Perioperative Timeline ({surgeryPhaseIndex + 1}/6)
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setIsSurgeryAutoPlaying(false);
                            setSurgeryPhaseIndex((p) => (p + 5) % 6);
                          }}
                          title="Previous Phase"
                          className="flex h-6 w-6 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsSurgeryAutoPlaying((a) => !a)}
                          className={`flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[9.5px] font-semibold transition ${
                            isSurgeryAutoPlaying
                              ? "border-amber-400/55 bg-amber-500/20 text-amber-200"
                              : "border-cyan-500/45 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
                          }`}
                        >
                          {isSurgeryAutoPlaying ? (
                            <>
                              <Pause className="h-2.5 w-2.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="h-2.5 w-2.5 fill-current" />
                              Auto-Play
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsSurgeryAutoPlaying(false);
                            setSurgeryPhaseIndex((p) => (p + 1) % 6);
                          }}
                          title="Next Phase"
                          className="flex h-6 w-6 items-center justify-center rounded border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-6 gap-1">
                      {SURGERY_PHASE_SHORT_LABELS.map((label, idx) => {
                        const isActive = surgeryPhaseIndex === idx;
                        const isPast = idx < surgeryPhaseIndex;
                        return (
                          <button
                            key={label}
                            type="button"
                            onClick={() => {
                              setIsSurgeryAutoPlaying(false);
                              setSurgeryPhaseIndex(idx);
                            }}
                            className={`rounded-md border px-0.5 py-1.5 text-center font-mono text-[9px] font-semibold transition ${
                              isActive
                                ? "border-cyan-400/70 bg-cyan-500/25 text-white shadow"
                                : isPast
                                  ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-300 hover:border-emerald-400/50"
                                  : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                            }`}
                          >
                            <div className="text-[8px] opacity-70">{idx + 1}</div>
                            <div className="truncate">{label}</div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="rounded-md border border-slate-800/85 bg-slate-900/55 px-2.5 py-1.5 text-[10px] font-medium text-cyan-200">
                      {activeSurgeryPhase.phaseLabel}
                    </div>
                  </div>

                  {/* 3. Live Active Phase Readout & Safety Verdict */}
                  {(() => {
                    const vTone = safetyVerdictTone(
                      surgeryTimeline.safetyVerdict,
                    );
                    return (
                      <div className="space-y-2 border-t border-slate-800/80 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Phase Telemetry &amp; Verdict
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${vTone.scoreBg}`}
                            >
                              {surgeryTimeline.overallSafetyScore.toFixed(0)}/100
                            </span>
                            <span
                              className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${vTone.pill}`}
                            >
                              {surgeryTimeline.safetyVerdict}
                            </span>
                          </div>
                        </div>

                        {/* Primary 4-KPI Grid */}
                        <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              ICP
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                activeSurgeryPhase.icpMmHg > 22
                                  ? "text-rose-300"
                                  : activeSurgeryPhase.icpMmHg > 16
                                    ? "text-amber-300"
                                    : "text-emerald-300"
                              }`}
                            >
                              {activeSurgeryPhase.icpMmHg.toFixed(1)}
                            </div>
                            <div className="text-[8px] text-slate-500">mmHg</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              CPP
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                activeSurgeryPhase.cppMmHg >= 65
                                  ? "text-emerald-300"
                                  : activeSurgeryPhase.cppMmHg >= 50
                                    ? "text-amber-300"
                                    : "text-rose-300"
                              }`}
                            >
                              {activeSurgeryPhase.cppMmHg.toFixed(0)}
                            </div>
                            <div className="text-[8px] text-slate-500">mmHg</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              Nav Drift
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                activeSurgeryPhase.brainShiftNavDriftMm > 6
                                  ? "text-rose-300"
                                  : activeSurgeryPhase.brainShiftNavDriftMm > 3
                                    ? "text-amber-300"
                                    : "text-cyan-300"
                              }`}
                            >
                              {activeSurgeryPhase.brainShiftNavDriftMm.toFixed(
                                1,
                              )}
                            </div>
                            <div className="text-[8px] text-slate-500">mm</div>
                          </div>
                          <div className="rounded-md border border-slate-800/85 bg-slate-900/65 p-1.5 text-center">
                            <div className="text-[8px] uppercase text-slate-400">
                              Retractor
                            </div>
                            <div
                              className={`mt-0.5 text-[11px] font-bold ${
                                activeSurgeryPhase.retractorPressureMmHg > 25
                                  ? "text-rose-300"
                                  : activeSurgeryPhase.retractorPressureMmHg > 18
                                    ? "text-amber-300"
                                    : "text-emerald-300"
                              }`}
                            >
                              {activeSurgeryPhase.retractorPressureMmHg.toFixed(
                                1,
                              )}
                            </div>
                            <div className="text-[8px] text-slate-500">mmHg</div>
                          </div>
                        </div>

                        {/* Secondary 4-KPI Row: Aneurysm Stress / Decompression / Pneumocephalus / CVR */}
                        <div className="grid grid-cols-4 gap-1 font-mono text-[9.5px]">
                          <div className="rounded-md border border-slate-800/75 bg-slate-950/65 p-1.5 text-center">
                            <div className="text-[7.5px] uppercase text-slate-400">
                              Aneur. σ
                            </div>
                            <div
                              className={`mt-0.5 text-[10.5px] font-semibold ${
                                activeSurgeryPhase.aneurysmWallStressKpa > 250
                                  ? "text-rose-300"
                                  : activeSurgeryPhase.aneurysmWallStressKpa > 0
                                    ? "text-amber-300"
                                    : "text-slate-400"
                              }`}
                            >
                              {activeSurgeryPhase.aneurysmWallStressKpa.toFixed(
                                0,
                              )}
                            </div>
                            <div className="text-[7.5px] text-slate-500">
                              kPa
                            </div>
                          </div>
                          <div className="rounded-md border border-slate-800/75 bg-slate-950/65 p-1.5 text-center">
                            <div className="text-[7.5px] uppercase text-slate-400">
                              Decomp
                            </div>
                            <div className="mt-0.5 text-[10.5px] font-semibold text-emerald-300">
                              {activeSurgeryPhase.opticVascularDecompressionPct.toFixed(
                                0,
                              )}
                              %
                            </div>
                            <div className="text-[7.5px] text-slate-500">
                              Relief
                            </div>
                          </div>
                          <div className="rounded-md border border-slate-800/75 bg-slate-950/65 p-1.5 text-center">
                            <div className="text-[7.5px] uppercase text-slate-400">
                              Pneumo
                            </div>
                            <div
                              className={`mt-0.5 text-[10.5px] font-semibold ${
                                activeSurgeryPhase.pneumocephalusMl > 15
                                  ? "text-amber-300"
                                  : "text-sky-300"
                              }`}
                            >
                              {activeSurgeryPhase.pneumocephalusMl.toFixed(1)}
                            </div>
                            <div className="text-[7.5px] text-slate-500">mL</div>
                          </div>
                          <div className="rounded-md border border-slate-800/75 bg-slate-950/65 p-1.5 text-center">
                            <div className="text-[7.5px] uppercase text-slate-400">
                              CVR
                            </div>
                            <div
                              className={`mt-0.5 text-[10.5px] font-semibold ${
                                activeSurgeryPhase.cerebrovascularReservePct >=
                                50
                                  ? "text-cyan-300"
                                  : activeSurgeryPhase.cerebrovascularReservePct >=
                                      30
                                    ? "text-amber-300"
                                    : "text-rose-300"
                              }`}
                            >
                              {activeSurgeryPhase.cerebrovascularReservePct.toFixed(
                                0,
                              )}
                              %
                            </div>
                            <div className="text-[7.5px] text-slate-500">
                              Vasc
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 4. Inline SVG 6-Phase Perioperative Trajectory Chart */}
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>6-Phase Perioperative Trajectory</span>
                      <span className="font-mono text-[9px] text-slate-500">
                        Click phase
                      </span>
                    </div>
                    <PerioperativeTrajectorySvg
                      timeline={surgeryTimeline}
                      activePhaseIndex={surgeryPhaseIndex}
                      onSelectPhase={(idx) => {
                        setIsSurgeryAutoPlaying(false);
                        setSurgeryPhaseIndex(idx);
                      }}
                    />
                    <div className="flex items-center justify-between px-0.5 font-mono text-[9px]">
                      <span className="flex items-center gap-1 text-rose-300">
                        <span className="h-1.5 w-3 rounded-full bg-rose-400" />
                        ICP {activeSurgeryPhase.icpMmHg.toFixed(1)}
                      </span>
                      <span className="flex items-center gap-1 text-cyan-300">
                        <span className="h-1.5 w-3 rounded-full bg-sky-400" />
                        Shift {activeSurgeryPhase.brainShiftNavDriftMm.toFixed(1)}mm
                      </span>
                      <span className="flex items-center gap-1 text-emerald-300">
                        <span className="h-1.5 w-3 rounded-full bg-emerald-400" />
                        Comp {activeSurgeryPhase.complianceReservePct.toFixed(0)}%
                      </span>
                    </div>
                  </div>

                  {/* 5. Intra-Op & Post-Op Control Sliders */}
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Intra-Op &amp; Post-Op Controls
                    </div>
                    <SliderRow
                      id="slider-surgery-csf-drain"
                      label="Intra-Op CSF Drainage"
                      value={intraOpCsfDrainageMl}
                      min={0}
                      max={45}
                      step={1}
                      unit=" mL"
                      onChange={setIntraOpCsfDrainageMl}
                    />
                    <SliderRow
                      id="slider-surgery-retraction"
                      label="Retraction Force"
                      value={Math.round(retractionIntensity * 100)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(pct) => setRetractionIntensity(pct / 100)}
                    />
                    <SliderRow
                      id="slider-surgery-intervention"
                      label="Resection / Clip / Bypass"
                      value={Math.round(interventionFraction * 100)}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(pct) => setInterventionFraction(pct / 100)}
                    />
                    <SliderRow
                      id="slider-surgery-elevation"
                      label="Head Elevation"
                      value={headElevationDeg}
                      min={0}
                      max={75}
                      step={1}
                      unit="°"
                      onChange={setHeadElevationDeg}
                    />
                    <SliderRow
                      id="slider-surgery-recovery-days"
                      label="Post-Op Recovery"
                      value={postOpRecoveryDays}
                      min={1}
                      max={14}
                      step={1}
                      unit=" d"
                      onChange={setPostOpRecoveryDays}
                    />
                  </div>

                  {/* 6. Clinical-Engineering Alerts Box + 1-Click JSON Certificate Download */}
                  <div className="space-y-2 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="h-3 w-3 text-amber-400" />
                        Clinical-Engineering Alerts
                      </span>
                      <span className="font-mono text-[9px] text-slate-500">
                        {surgeryTimeline.alerts.length} active
                      </span>
                    </div>

                    {surgeryTimeline.alerts.length === 0 ? (
                      <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-2.5 py-2 text-[10px] text-emerald-200">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>
                          All perioperative biomechanical, vascular &amp; ICP
                          thresholds within nominal bounds.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {surgeryTimeline.alerts.map((alertText, idx) => (
                          <div
                            key={idx}
                            className="flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[10px] leading-snug text-amber-100"
                          >
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                            <span>{alertText}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleDownloadPerioperativeCertificate}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-2 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-300" />
                      Export Perioperative Certificate (JSON)
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {/* Natural-Language Robotics Constraint Input */}
                  <div className="space-y-2">
                    <label
                      htmlFor="simforge-constraints"
                      className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                    >
                      Natural-Language Geometry Constraints
                    </label>
                    <textarea
                      id="simforge-constraints"
                      rows={3}
                      value={constraintPrompt}
                      disabled={isBusy}
                      onChange={(e) => setConstraintPrompt(e.target.value)}
                      placeholder="Describe vessel avoidance priority, brain shift tolerance, or margin constraints..."
                      className="w-full resize-none rounded-lg border border-slate-700/80 bg-slate-900/90 p-2 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1">
                      {QUICK_PROMPTS.map((q, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConstraintPrompt(q)}
                          className="rounded border border-slate-800 bg-slate-900/70 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-slate-700 hover:text-slate-200"
                        >
                          Preset {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Optional User Gemini API Key (component state only) */}
                  <div className="space-y-1">
                    <label
                      htmlFor="simforge-api-key"
                      className="flex items-center gap-1 text-[10px] font-medium text-slate-400"
                    >
                      <KeyRound className="h-3 w-3 text-slate-500" />
                      Optional Gemini API Key (session memory only)
                    </label>
                    <input
                      id="simforge-api-key"
                      type="password"
                      value={userApiKey}
                      onChange={(e) => setUserApiKey(e.target.value)}
                      placeholder="Leave blank to use server GEMINI_API_KEY"
                      autoComplete="off"
                      className="w-full rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder-slate-500 focus:border-violet-400 focus:outline-none"
                    />
                  </div>

                  {/* 3 Closed-Loop Action Buttons */}
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={isBusy || !constraintPrompt.trim()}
                      onClick={handleCompileConstraints}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isCompiling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      )}
                      Compile Constraints
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRunAutonomousOptimization}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-cyan-600 px-3 py-2.5 text-xs font-semibold text-white shadow-lg shadow-violet-950/50 transition hover:from-violet-500 hover:to-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isOptimizing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" />
                      )}
                      Run Autonomous Optimization (Vision + Tool Calling)
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRunRedTeam}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isRedTeaming ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      Run Red-Team Stress Test
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRunGeminiScenarioPlan}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-400/45 bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isPlanningScenario ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                      )}
                      Audit 3D Pathology, Ghost Physics & Craniotomy (Stages 3–5)
                    </button>
                  </div>

                  {/* Compiled Constraints Readout */}
                  {compiledConstraints && (
                    <div className="space-y-1.5 rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-2.5 text-[10px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold uppercase tracking-wider text-cyan-300">
                          Compiled Constraints
                        </span>
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] text-cyan-200">
                          {compiledConstraints.modelUsed}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 font-mono text-[9px]">
                        <div className="rounded bg-slate-950/70 px-1.5 py-1">
                          <div className="text-slate-400">Target Risk</div>
                          <div className="text-emerald-300">
                            &lt;
                            {(
                              compiledConstraints.targetCollisionProbMax * 100
                            ).toFixed(2)}
                            %
                          </div>
                        </div>
                        <div className="rounded bg-slate-950/70 px-1.5 py-1">
                          <div className="text-slate-400">Shift / Margin</div>
                          <div className="text-slate-100">
                            {compiledConstraints.brainShiftMeanMm.toFixed(1)}/
                            {compiledConstraints.safetyMarginMm.toFixed(1)}mm
                          </div>
                        </div>
                        <div className="rounded bg-slate-950/70 px-1.5 py-1">
                          <div className="text-slate-400">Weights S/L/C</div>
                          <div className="text-cyan-200">
                            {Math.round(
                              compiledConstraints.objectiveWeights.safety * 100,
                            )}
                            /
                            {Math.round(
                              compiledConstraints.objectiveWeights.pathLength *
                                100,
                            )}
                            /
                            {Math.round(
                              compiledConstraints.objectiveWeights.clearance *
                                100,
                            )}
                          </div>
                        </div>
                      </div>
                      <p className="leading-snug text-slate-300">
                        {compiledConstraints.rationale}
                      </p>
                      {compiledDeltaNote && (
                        <div className="rounded border border-cyan-500/30 bg-slate-950/80 px-2 py-1.5 text-[9.5px] leading-snug text-cyan-100">
                          {compiledDeltaNote}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Before / After Comparison Toggle */}
                  {naiveBaseline && optimizedWinner && (
                    <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                          Before / After Comparison
                        </span>
                        <div className="flex rounded-md bg-slate-900 p-0.5 ring-1 ring-slate-800">
                          <button
                            type="button"
                            onClick={() => handleToggleComparison("naive")}
                            className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                              comparisonView === "naive"
                                ? "bg-rose-500/25 text-rose-200"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            Naive
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleComparison("optimized")}
                            className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                              comparisonView === "optimized"
                                ? "bg-emerald-500/25 text-emerald-200"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            Optimized
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                        <div className="rounded bg-slate-950/70 p-1.5">
                          <div className="text-[9px] text-slate-400">Naive</div>
                          <div className="text-rose-300">
                            {(
                              naiveBaseline.result.collisionProbTotal * 100
                            ).toFixed(1)}
                            % risk
                          </div>
                          <div className="text-slate-400">
                            P95{" "}
                            {naiveBaseline.result.minDistanceP95Mm.toFixed(1)}mm
                          </div>
                        </div>
                        <div className="rounded bg-slate-950/70 p-1.5">
                          <div className="text-[9px] text-slate-400">
                            Optimized
                          </div>
                          <div className="text-emerald-300">
                            {(
                              optimizedWinner.result.collisionProbTotal * 100
                            ).toFixed(2)}
                            % risk
                          </div>
                          <div className="text-slate-400">
                            P95{" "}
                            {optimizedWinner.result.minDistanceP95Mm.toFixed(1)}
                            mm
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Vision Diagnosis, Tool-Call Trace & 4 Worker-Evaluated Candidates */}
                  {activeIteration && (
                    <div className="space-y-2 rounded-lg border border-violet-500/30 bg-violet-950/20 p-2.5 text-[10px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold uppercase tracking-wider text-violet-300">
                          Vision &amp; Tool-Call Candidates
                        </span>
                        <div className="flex gap-1">
                          {optimizationIterations.map((it, idx) => (
                            <button
                              key={it.iteration}
                              type="button"
                              onClick={() => setSelectedIterationIdx(idx)}
                              className={`rounded px-1.5 py-0.5 font-mono text-[9px] transition ${
                                idx === selectedIterationIdx
                                  ? "bg-violet-500/30 text-violet-100 ring-1 ring-violet-400/50"
                                  : "bg-slate-900 text-slate-400 hover:text-slate-200"
                              }`}
                            >
                              Iter {it.iteration}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Visual diagnosis */}
                      <p className="rounded border border-slate-800/80 bg-slate-950/60 p-1.5 leading-snug text-slate-200">
                        {activeIteration.visualDiagnosis}
                      </p>

                      {/* Tool call trace badges */}
                      <div className="flex flex-wrap items-center gap-1 font-mono text-[9px] text-slate-300">
                        <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-200">
                          {activeIteration.toolCallTrace.toolName}
                        </span>
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-300">
                          {activeIteration.toolCallTrace.modelUsed}
                        </span>
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 text-cyan-300">
                          Vision:{" "}
                          {activeIteration.toolCallTrace.includedVisionSnapshot
                            ? "PNG"
                            : "Telemetry"}
                        </span>
                        {activeIteration.toolCallTrace.clampedAdjustments >
                          0 && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                            Clamped:{" "}
                            {activeIteration.toolCallTrace.clampedAdjustments}
                          </span>
                        )}
                      </div>

                      {/* 4 evaluated candidates */}
                      <div className="space-y-1">
                        {activeIteration.candidates.map((cand) => (
                          <button
                            key={cand.index}
                            type="button"
                            onClick={() =>
                              setSpherical({
                                thetaDeg: cand.thetaDeg,
                                phiDeg: cand.phiDeg,
                              })
                            }
                            className={`w-full rounded border px-2 py-1.5 text-left transition ${
                              cand.isWinner
                                ? "border-emerald-500/45 bg-emerald-950/30 hover:bg-emerald-950/45"
                                : "border-slate-800/80 bg-slate-950/60 hover:border-slate-700"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 font-mono">
                              <span className="text-slate-200">
                                #{cand.index} θ={cand.thetaDeg.toFixed(1)}° φ=
                                {cand.phiDeg.toFixed(1)}°
                                {cand.isWinner && (
                                  <span className="ml-1.5 rounded bg-emerald-500/25 px-1 py-0.5 text-[8px] font-bold text-emerald-300">
                                    BEST
                                  </span>
                                )}
                              </span>
                              <span
                                className={
                                  cand.collisionProbTotal < 0.01
                                    ? "font-semibold text-emerald-300"
                                    : cand.collisionProbTotal <= 0.15
                                      ? "font-semibold text-amber-300"
                                      : "font-semibold text-rose-300"
                                }
                              >
                                {(cand.collisionProbTotal * 100).toFixed(2)}%
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between font-mono text-[9px] text-slate-400">
                              <span>P95 {cand.minDistanceP95Mm.toFixed(2)}mm</span>
                              <span>L {cand.pathLengthMm.toFixed(1)}mm</span>
                              <span>{cand.elapsedMs.toFixed(1)}ms</span>
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-slate-400">
                              {cand.rationale}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Red-Team Stress Test & Geometric Robustness Certificate */}
                  {redTeamReport && (
                    <div className="space-y-2 rounded-lg border border-amber-500/30 bg-slate-900/70 p-2.5 text-[10px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold uppercase tracking-wider text-amber-300">
                          Red-Team &amp; Certificate
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                            {redTeamReport.modelUsed}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                              redTeamReport.overallStatus === "PASS"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : redTeamReport.overallStatus ===
                                    "CONDITIONAL_PASS"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                            }`}
                          >
                            {redTeamReport.overallStatus === "FAIL"
                              ? "STRESS BREACH (FAIL)"
                              : redTeamReport.overallStatus}
                          </span>
                        </div>
                      </div>

                      {/* Explicit framing: Nominal Corridor Safety vs. Extreme Adversarial Stress Envelope */}
                      <div className="rounded border border-slate-800 bg-slate-950/80 px-2 py-1.5 text-[9.5px] leading-snug">
                        <div className="flex flex-wrap items-center justify-between gap-1 font-mono">
                          <span className="text-slate-400">
                            Nominal Corridor:
                          </span>
                          <span
                            className={
                              (optimizedWinner?.result.collisionProbTotal ??
                                result?.collisionProbTotal ??
                                1) < 0.01
                                ? "font-semibold text-emerald-300"
                                : "font-semibold text-rose-300"
                            }
                          >
                            {(
                              (optimizedWinner?.result.collisionProbTotal ??
                                result?.collisionProbTotal ??
                                0) * 100
                            ).toFixed(2)}
                            %{" "}
                            {(optimizedWinner?.result.collisionProbTotal ??
                              result?.collisionProbTotal ??
                              1) < 0.01
                              ? "PASS (<1%)"
                              : "UNOPTIMIZED"}
                          </span>
                        </div>
                        {redTeamReport.overallStatus === "FAIL" && (
                          <p className="mt-1 text-amber-200/90">
                            Expected under extreme adversarial stress: Red-Team
                            deliberately pushes shift &amp; angular errors far
                            beyond nominal bounds to locate the failure
                            envelope—not a failure of the nominal{" "}
                            {(
                              (optimizedWinner?.result.collisionProbTotal ??
                                result?.collisionProbTotal ??
                                0) * 100
                            ).toFixed(2)}
                            % corridor.
                          </p>
                        )}
                      </div>

                      {redTeamReport.scenarios.map((sc) => (
                        <div
                          key={sc.id}
                          className="space-y-1 rounded border border-slate-800/90 bg-slate-950/70 p-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold text-slate-100">
                              {sc.name}
                            </span>
                            <span
                              className={`shrink-0 font-mono font-semibold ${
                                sc.stressTest.passed
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                              }`}
                            >
                              {(sc.stressTest.collisionProbTotal * 100).toFixed(
                                2,
                              )}
                              %{" "}
                              {sc.stressTest.passed
                                ? "PASS (<5% stress)"
                                : "BREACH (>5% stress)"}
                            </span>
                          </div>
                          <p className="leading-snug text-slate-400">
                            {sc.description}
                          </p>
                          <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[9px] text-slate-400">
                            <span>
                              shift={sc.perturbationOverrides.brainShiftMeanMm}mm
                            </span>
                            <span>
                              σ_e={sc.perturbationOverrides.sigmaEntryMm}mm
                            </span>
                            <span>
                              σ_a={sc.perturbationOverrides.sigmaAngleDeg}°
                            </span>
                            <span className="text-cyan-300">
                              P95={sc.stressTest.minDistanceP95Mm.toFixed(2)}mm
                            </span>
                            <span>
                              ({sc.evaluatedBy} · {sc.stressTest.elapsedMs.toFixed(1)}ms)
                            </span>
                          </div>
                        </div>
                      ))}

                      <div className="rounded border border-slate-800/80 bg-slate-950/60 p-2">
                        <div className="font-mono text-[9px] uppercase tracking-wider text-slate-400">
                          Certificate Summary
                        </div>
                        <p className="mt-0.5 leading-snug text-slate-200">
                          {redTeamReport.certificateSummary}
                        </p>
                      </div>

                      {redTeamReport.residualRiskNotes.length > 0 && (
                        <div className="space-y-1">
                          <div className="font-mono text-[9px] uppercase tracking-wider text-slate-400">
                            Residual Risk Notes
                          </div>
                          <ul className="list-disc space-y-0.5 pl-4 text-slate-300">
                            {redTeamReport.residualRiskNotes.map(
                              (note, idx) => (
                                <li key={idx} className="leading-snug">
                                  {note}
                                </li>
                              ),
                            )}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Download JSON Robustness Certificate */}
                  <button
                    type="button"
                    disabled={!result}
                    onClick={handleDownloadCertificate}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-40"
                  >
                    {redTeamReport ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    {redTeamReport
                      ? "Download Certified Robustness Report (JSON)"
                      : optimizedWinner
                        ? "Download Optimized Corridor Report (JSON)"
                        : "Download Current Corridor Snapshot (JSON)"}
                  </button>

                  {/* Live Gemini Tool-Call Trace Log (flat flow — avoids nested scroll trap) */}
                  <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Terminal className="h-3 w-3 text-violet-400" />
                        Live Tool-Call Trace
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[9px]">
                        <span className="text-slate-500">
                          {traceLogs.length} events
                        </span>
                        {traceLogs.length > 5 && (
                          <button
                            type="button"
                            onClick={() => setTraceExpanded((v) => !v)}
                            className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-cyan-300 hover:border-cyan-500/50"
                          >
                            {traceExpanded ? "Show latest 5" : `Show all (${traceLogs.length})`}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {(traceExpanded ? traceLogs : traceLogs.slice(0, 5)).map((log) => {
                        const accent =
                          log.kind === "success"
                            ? "border-emerald-500/35 bg-emerald-950/25 text-emerald-200"
                            : log.kind === "error"
                              ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                              : log.kind === "warn"
                                ? "border-amber-500/35 bg-amber-950/25 text-amber-200"
                                : log.kind === "tool"
                                  ? "border-violet-500/35 bg-violet-950/25 text-violet-200"
                                  : log.kind === "worker"
                                    ? "border-cyan-500/30 bg-cyan-950/20 text-cyan-200"
                                    : "border-slate-800 bg-slate-900/60 text-slate-300";
                        return (
                          <div
                            key={log.id}
                            className={`rounded-md border px-2 py-1.5 text-[10px] ${accent}`}
                          >
                            <div className="flex items-center justify-between gap-2 font-mono">
                              <span className="font-semibold">{log.title}</span>
                              <span className="shrink-0 text-[9px] opacity-65">
                                {log.timestamp}
                              </span>
                            </div>
                            <p className="mt-0.5 leading-snug opacity-85">
                              {log.detail}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
