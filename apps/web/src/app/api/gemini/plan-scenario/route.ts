import { FunctionCallingConfigMode, type Part } from "@google/genai";
import { NextResponse } from "next/server";
import {
  BIOMECH_PHYS_ALL,
  BIOMECH_PHYS_DURA,
  BIOMECH_PHYS_SKULL,
  SURGICAL_APPROACH_CATALOG,
  solveCranialBiomechanics,
  solveSurgeryTimeline,
} from "@simforge/sim-core-ts";
import {
  GeminiRouteError,
  buildSystemInstruction,
  createGeminiClient,
  enforceRateLimit,
  getGeminiModel,
  handleGeminiRouteError,
  parseAndValidateRequest,
  parseCanvasSnapshotBase64,
  rateLimitHeaders,
  resolveGeminiApiKey,
} from "@/lib/gemini-client";
import {
  APPLY_PERIOPERATIVE_PLAN_DECLARATION,
  APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
  PlanScenarioRequestSchema,
  PlanScenarioResponseSchema,
  extractPerioperativePlanFromResponse,
  roundTo,
} from "@/lib/gemini-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_ROLE = [
  "You are the SimForge Stages 3–5 Perioperative & Biomechanical Geometry Copilot operating exclusively on a synthetic MNI152 research phantom.",
  "Inspect the live 3D WebGL viewport snapshot (if attached) alongside the active pathology, Monro-Kellie Ghost Physics state, and 6-phase craniotomy solver metrics.",
  "Your objective is to invoke `apply_perioperative_plan` with optimal synthetic engineering parameters:",
  "- Match the craniotomy approach to the active synthetic pathology:",
  "  * `tuberculum_meningioma` -> `supraorbital_keyhole` (or `pterional` for wide optic-carotid access)",
  "  * `intraventricular_tumor` -> `interhemispheric` (transcallosal corridor avoids deep lateral cortex traversal)",
  "  * `acoma_aneurysm` -> `pterional` (classic Sylvian fissure split & proximal ICA control)",
  "  * `moyamoya_vasculopathy` -> `pterional` (direct STA-MCA bypass corridor)",
  "  * `none` -> `pterional` (baseline Sylvian corridor)",
  "- Keep `retractionIntensity` low (0.18–0.30) to minimize cortical retractor pressure while using balanced `intraOpCsfDrainageMl` (16–28 mL) and `headElevationDeg` (20–30 deg) to preserve CPP > 65 mmHg and limit navigation shift.",
  "- If skull or dura Ghost Physics confinement is currently OFF, set `enforceFullGhostPhysics: true` and explain the 2.35x unconstrained sag risk in `ghostPhysicsAnalysis`.",
  "You MUST invoke `apply_perioperative_plan` directly.",
].join("\n");

function summarizeVerifiedMetrics(
  surgeryResult: ReturnType<typeof solveSurgeryTimeline>,
  biomechResult: ReturnType<typeof solveCranialBiomechanics>,
) {
  const minCppMmHg = Math.min(...surgeryResult.phases.map((p) => p.cppMmHg));
  const postOpIcpMmHg = surgeryResult.phases[5].icpMmHg;
  return {
    approachId: surgeryResult.params.approachId,
    approachLabel: surgeryResult.approach.name,
    overallSafetyScore: roundTo(surgeryResult.overallSafetyScore, 1),
    safetyVerdict: surgeryResult.safetyVerdict,
    peakRetractorPressureMmHg: roundTo(surgeryResult.peakRetractorPressureMmHg, 1),
    peakNavDriftMm: roundTo(surgeryResult.peakNavDriftMm, 2),
    minCppMmHg: roundTo(minCppMmHg, 1),
    postOpIcpMmHg: roundTo(postOpIcpMmHg, 1),
    biomechMidlineShiftMm: roundTo(biomechResult.midlineShiftMm, 2),
    biomechMaxDisplacementMm: roundTo(biomechResult.maxDisplacementMm, 2),
  };
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rateVerdict = enforceRateLimit(request);
    const body = await parseAndValidateRequest(
      request,
      PlanScenarioRequestSchema,
    );
    const snapshot = parseCanvasSnapshotBase64(body.canvasSnapshotBase64);
    const apiKey = resolveGeminiApiKey(request);

    // 1. Deterministic Baseline Evaluation (BEFORE Gemini)
    const baselineSurgery = solveSurgeryTimeline({
      approachId: body.approachId,
      pathologyId: body.pathologyId,
      progression: body.progression,
      chronicityMonths: body.chronicityMonths,
      edemaFactor: body.edemaFactor,
      meanArterialPressureMmHg: body.meanArterialPressureMmHg,
      intraOpCsfDrainageMl: body.intraOpCsfDrainageMl,
      retractionIntensity: body.retractionIntensity,
      interventionFraction: body.interventionFraction,
      headElevationDeg: body.headElevationDeg,
      postOpRecoveryDays: body.postOpRecoveryDays,
    });

    const baselineBiomech = solveCranialBiomechanics({
      headPitchDeg: body.headPitchDeg,
      headRollDeg: body.headRollDeg,
      csfDrainageFraction: body.csfDrainageFraction,
      parenchymaStiffnessKpa: body.parenchymaStiffnessKpa,
      physicsMask: body.biomechPhysicsMask,
    });

    const baselineMetrics = summarizeVerifiedMetrics(
      baselineSurgery,
      baselineBiomech,
    );

    const skullOn = (body.biomechPhysicsMask & BIOMECH_PHYS_SKULL) !== 0;
    const duraOn = (body.biomechPhysicsMask & BIOMECH_PHYS_DURA) !== 0;

    const catalogSummary = SURGICAL_APPROACH_CATALOG.map(
      (a) =>
        `  - ${a.id} (${a.name}): flap=${a.flapAreaCm2} cm2, recommendedFor=[${a.recommendedForPathologies.join(", ")}]`,
    ).join("\n");

    const preOpPhase = baselineSurgery.phases[0];
    const promptText = [
      "Active Synthetic MNI152 Scenario State (Stages 3–5):",
      `- Pathology: ${body.pathologyId} (progression=${Math.round(body.progression * 100)}%, chronicity=${body.chronicityMonths} mo, edema=${Math.round(body.edemaFactor * 100)}%, MAP=${body.meanArterialPressureMmHg} mmHg)`,
      `- Baseline Langfitt Homeostasis: ICP=${preOpPhase.icpMmHg.toFixed(1)} mmHg, CPP=${preOpPhase.cppMmHg.toFixed(1)} mmHg, reserve=${preOpPhase.complianceReservePct.toFixed(0)}%, midlineShift=${baselineBiomech.midlineShiftMm.toFixed(2)} mm`,
      `- Current Craniotomy Approach: ${body.approachId} (phase=${body.phaseIndex}/5, CSF drainage=${body.intraOpCsfDrainageMl} mL, retraction=${body.retractionIntensity.toFixed(2)}, headElevation=${body.headElevationDeg} deg)`,
      `- Baseline Deterministic Surgery Metrics: score=${baselineMetrics.overallSafetyScore}/100 (${baselineMetrics.safetyVerdict}), peakRetractor=${baselineMetrics.peakRetractorPressureMmHg} mmHg, peakNavDrift=${baselineMetrics.peakNavDriftMm} mm, minCPP=${baselineMetrics.minCppMmHg} mmHg, postOpICP=${baselineMetrics.postOpIcpMmHg} mmHg`,
      `- Baseline Ghost Physics (Monro-Kellie XPBD): headPitch=${body.headPitchDeg} deg, headRoll=${body.headRollDeg} deg, skullPhysics=${skullOn ? "ON" : "OFF (ABLATED!)"}, duraPhysics=${duraOn ? "ON" : "OFF (ABLATED!)"}, midlineShift=${baselineMetrics.biomechMidlineShiftMm} mm, maxDisp=${baselineMetrics.biomechMaxDisplacementMm} mm`,
      "",
      "Available Synthetic Craniotomy Approaches:",
      catalogSummary,
      "",
      body.userGoal
        ? `User Engineering Goal: "${body.userGoal}"`
        : "User Engineering Goal: Audit the current 3D scene and optimize craniotomy approach, CSF drainage, retractor load, head positioning, and Ghost Physics confinement.",
      "",
      snapshot
        ? "An inline 3D WebGL viewport snapshot is attached. Visually inspect the anatomical structures, active pathology, and approach geometry, then invoke `apply_perioperative_plan`."
        : "No viewport snapshot attached; use the exact deterministic state above and invoke `apply_perioperative_plan`.",
    ].join("\n");

    const parts: Part[] = [{ text: promptText }];
    if (snapshot) {
      parts.push({
        inlineData: {
          mimeType: snapshot.mimeType,
          data: snapshot.data,
        },
      });
    }

    const model = getGeminiModel();
    const ai = createGeminiClient(apiKey);

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction: buildSystemInstruction(SYSTEM_ROLE),
        temperature: 0.25,
        tools: [
          {
            functionDeclarations: [APPLY_PERIOPERATIVE_PLAN_DECLARATION],
          },
        ],
        toolConfig: {
          functionCallingConfig: {
            mode: FunctionCallingConfigMode.ANY,
            allowedFunctionNames: [APPLY_PERIOPERATIVE_PLAN_TOOL_NAME],
          },
        },
      },
    });

    let extracted;
    try {
      extracted = extractPerioperativePlanFromResponse(response, body.approachId);
    } catch (extractErr) {
      throw new GeminiRouteError({
        status: 502,
        code: "INVALID_MODEL_OUTPUT",
        message:
          extractErr instanceof Error
            ? extractErr.message
            : "Failed to extract perioperative plan from Gemini tool call.",
      });
    }

    // 2. Deterministic Server-Side Physics Verification (AFTER Gemini)
    const plannedPhysicsMask = extracted.plan.enforceFullGhostPhysics
      ? BIOMECH_PHYS_ALL
      : body.biomechPhysicsMask;

    const plannedSurgery = solveSurgeryTimeline({
      approachId: extracted.plan.recommendedApproachId,
      pathologyId: body.pathologyId,
      progression: body.progression,
      chronicityMonths: body.chronicityMonths,
      edemaFactor: body.edemaFactor,
      meanArterialPressureMmHg: body.meanArterialPressureMmHg,
      intraOpCsfDrainageMl: extracted.plan.intraOpCsfDrainageMl,
      retractionIntensity: extracted.plan.retractionIntensity,
      interventionFraction: body.interventionFraction,
      headElevationDeg: extracted.plan.headElevationDeg,
      postOpRecoveryDays: body.postOpRecoveryDays,
    });

    const plannedBiomech = solveCranialBiomechanics({
      headPitchDeg: extracted.plan.recommendedHeadPitchDeg,
      headRollDeg: extracted.plan.recommendedHeadRollDeg,
      csfDrainageFraction: body.csfDrainageFraction,
      parenchymaStiffnessKpa: body.parenchymaStiffnessKpa,
      physicsMask: plannedPhysicsMask,
    });

    const plannedMetrics = summarizeVerifiedMetrics(
      plannedSurgery,
      plannedBiomech,
    );

    const payload = PlanScenarioResponseSchema.parse({
      plan: extracted.plan,
      visualSceneAudit: extracted.visualSceneAudit,
      ghostPhysicsAnalysis: extracted.ghostPhysicsAnalysis,
      approachRationale: extracted.approachRationale,
      riskMitigations: extracted.riskMitigations,
      baselineMetrics,
      plannedMetrics,
      deltas: {
        safetyScoreDelta: roundTo(
          plannedMetrics.overallSafetyScore - baselineMetrics.overallSafetyScore,
          1,
        ),
        retractorPressureDeltaMmHg: roundTo(
          plannedMetrics.peakRetractorPressureMmHg -
            baselineMetrics.peakRetractorPressureMmHg,
          1,
        ),
        navDriftDeltaMm: roundTo(
          plannedMetrics.peakNavDriftMm - baselineMetrics.peakNavDriftMm,
          2,
        ),
        minCppDeltaMmHg: roundTo(
          plannedMetrics.minCppMmHg - baselineMetrics.minCppMmHg,
          1,
        ),
        biomechShiftDeltaMm: roundTo(
          plannedMetrics.biomechMidlineShiftMm -
            baselineMetrics.biomechMidlineShiftMm,
          2,
        ),
      },
      toolTrace: {
        toolName: APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
        hadVisualSnapshot: Boolean(snapshot),
        physicsVerified: true,
        approachChanged:
          extracted.plan.recommendedApproachId !== body.approachId,
        ghostPhysicsRestored:
          plannedPhysicsMask !== body.biomechPhysicsMask &&
          extracted.plan.enforceFullGhostPhysics,
      },
      model,
    });

    return NextResponse.json(payload, {
      status: 200,
      headers: rateLimitHeaders(rateVerdict),
    });
  } catch (err) {
    return handleGeminiRouteError(err);
  }
}
