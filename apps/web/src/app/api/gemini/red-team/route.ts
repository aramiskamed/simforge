import { NextResponse } from "next/server";
import {
  COMPLIANCE_DISCLAIMER,
  getPhantomById,
  runMonteCarloBatch,
  sphericalToEntryPoint,
} from "@simforge/sim-core-ts";
import {
  buildPhantomGeometryDigest,
  buildSystemInstruction,
  createGeminiClient,
  enforceRateLimit,
  getGeminiModel,
  handleGeminiRouteError,
  parseAndValidateRequest,
  parseModelJsonSafely,
  rateLimitHeaders,
  resolveGeminiApiKey,
} from "@/lib/gemini-client";
import {
  RED_TEAM_RESPONSE_SCHEMA,
  RedTeamModelOutputSchema,
  RedTeamRequestSchema,
  RedTeamResponseSchema,
  clampNumber,
  normalizeDirectionVec3,
  roundTo,
} from "@/lib/gemini-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_ROLE = [
  "You are a Robotics Geometry Red-Team Stress-Test Auditor evaluating a candidate trajectory on a synthetic parametric phantom.",
  "Synthesize exactly 2 distinct, physically plausible stress scenarios to probe the winning corridor's safety envelope:",
  "  - Scenario 1 (Elevated Operational Stress): Moderate realistic perturbation (e.g., ~1.3x-1.5x brain shift with oblique lateral component and moderate angular/entry drift) to test whether the optimized corridor holds its margin under realistic off-nominal drift.",
  "  - Scenario 2 (Extreme Failure-Envelope Boundary): Severe worst-case perturbation (e.g., ~2x angular insertion error + high gravity shift toward the nearest critical vessel) designed to locate where the corridor's physical safety margin finally breaks.",
  "Keep all perturbation bounds realistic:",
  "  - sigmaEntryMm: [0.5, 6.0]",
  "  - sigmaAngleDeg: [0.5, 5.0]",
  "  - brainShiftMeanMm: [2.0, 15.0]",
  "  - brainShiftVector: 3-number direction vector [gx, gy, gz]",
  "Also write an engineering Geometric Robustness Certificate summary that explicitly distinguishes nominal corridor safety from extreme adversarial boundary findings, plus 2-4 concise residual risk notes focused purely on synthetic phantom geometry.",
  "Output strictly valid JSON matching the provided responseSchema.",
].join("\n");

const RED_TEAM_PASS_THRESHOLD = 0.05;
const RED_TEAM_CONDITIONAL_THRESHOLD = 0.15;

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rateVerdict = enforceRateLimit(request);
    const body = await parseAndValidateRequest(request, RedTeamRequestSchema);
    const apiKey = resolveGeminiApiKey(request);

    const phantom = getPhantomById(body.phantomId);
    const entryPoint = sphericalToEntryPoint(
      body.winningEntry.thetaDeg,
      body.winningEntry.phiDeg,
      phantom.skullBoundary.radiusMm,
      phantom.skullBoundary.center,
    );

    const baseParams = {
      cannulaRadiusMm:
        body.baseParams?.cannulaRadiusMm ?? phantom.defaultParams.cannulaRadiusMm,
      safetyMarginMm:
        body.baseParams?.safetyMarginMm ?? phantom.defaultParams.safetyMarginMm,
      numSamples: body.baseParams?.numSamples ?? 5000,
      sigmaEntryMm:
        body.baseParams?.sigmaEntryMm ?? phantom.defaultParams.sigmaEntryMm,
      sigmaAngleDeg:
        body.baseParams?.sigmaAngleDeg ?? phantom.defaultParams.sigmaAngleDeg,
      brainShiftMeanMm:
        body.baseParams?.brainShiftMeanMm ??
        phantom.defaultParams.brainShiftMeanMm,
      brainShiftVector:
        body.baseParams?.brainShiftVector ??
        phantom.defaultParams.brainShiftVector,
      seed: body.baseParams?.seed ?? phantom.defaultParams.seed,
    };

    const userPrompt = [
      buildPhantomGeometryDigest(body.phantomId),
      "",
      `Winning Corridor Entry: thetaDeg=${body.winningEntry.thetaDeg.toFixed(2)}, phiDeg=${body.winningEntry.phiDeg.toFixed(2)} -> 3D [${entryPoint.map((v) => v.toFixed(1)).join(", ")}] mm`,
      `Active Constraints Summary: ${body.constraintsSummary}`,
      "",
      "Baseline Winning Corridor Telemetry:",
      JSON.stringify(body.baselineTelemetry, null, 2),
      "",
      "Nominal Perturbation Parameters:",
      JSON.stringify(baseParams, null, 2),
      "",
      "Generate exactly 2 adversarial worst-case physical perturbation scenarios, a Geometric Robustness Certificate summary, and concise residual risk notes.",
    ].join("\n");

    const model = getGeminiModel();
    const ai = createGeminiClient(apiKey);

    const response = await ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction: buildSystemInstruction(SYSTEM_ROLE),
        temperature: 0.3,
        responseMimeType: "application/json",
        responseSchema: RED_TEAM_RESPONSE_SCHEMA,
      },
    });

    const parsedModel = parseModelJsonSafely(
      response.text,
      RedTeamModelOutputSchema,
    );

    const enrichedScenarios = parsedModel.scenarios.map((scenario, idx) => {
      const overrides = {
        sigmaEntryMm: roundTo(
          clampNumber(scenario.perturbationOverrides.sigmaEntryMm, 0.1, 8.0),
          2,
        ),
        sigmaAngleDeg: roundTo(
          clampNumber(scenario.perturbationOverrides.sigmaAngleDeg, 0.1, 6.0),
          2,
        ),
        brainShiftMeanMm: roundTo(
          clampNumber(
            scenario.perturbationOverrides.brainShiftMeanMm,
            0.0,
            20.0,
          ),
          2,
        ),
        brainShiftVector: normalizeDirectionVec3(
          scenario.perturbationOverrides.brainShiftVector,
        ),
        ...(scenario.perturbationOverrides.safetyMarginMm !== undefined
          ? {
              safetyMarginMm: roundTo(
                clampNumber(
                  scenario.perturbationOverrides.safetyMarginMm,
                  0.2,
                  8.0,
                ),
                2,
              ),
            }
          : {}),
      };

      if (!body.runServerStressTest) {
        return {
          id: scenario.id,
          name: scenario.name,
          description: scenario.description,
          perturbationOverrides: overrides,
        };
      }

      const scenarioSeed = baseParams.seed + 1009 * (idx + 1);
      const mcResult = runMonteCarloBatch(
        {
          phantomId: body.phantomId,
          entryPoint,
          targetPoint: phantom.target.center,
          cannulaRadiusMm: baseParams.cannulaRadiusMm,
          safetyMarginMm: overrides.safetyMarginMm ?? baseParams.safetyMarginMm,
          numSamples: baseParams.numSamples,
          sigmaEntryMm: overrides.sigmaEntryMm,
          sigmaAngleDeg: overrides.sigmaAngleDeg,
          brainShiftMeanMm: overrides.brainShiftMeanMm,
          brainShiftVector: overrides.brainShiftVector,
          seed: scenarioSeed,
          maxVisualRays: 0,
        },
        phantom,
      );

      return {
        id: scenario.id,
        name: scenario.name,
        description: scenario.description,
        perturbationOverrides: overrides,
        stressTest: {
          numSamples: mcResult.numSamples,
          seed: mcResult.seed,
          collisionProbTotal: roundTo(mcResult.collisionProbTotal, 4),
          collisionProbByStructure: mcResult.collisionProbByStructure,
          minDistanceP95Mm: roundTo(mcResult.minDistanceP95Mm, 3),
          pathLengthMm: roundTo(mcResult.pathLengthMm, 2),
          dominantFailureFactor: mcResult.dominantFailureFactor,
          elapsedMs: roundTo(mcResult.elapsedMs, 2),
          passed: mcResult.collisionProbTotal < RED_TEAM_PASS_THRESHOLD,
        },
      };
    });

    let overallStatus: "PASS" | "CONDITIONAL_PASS" | "FAIL";
    if (body.runServerStressTest) {
      const probs = enrichedScenarios.map(
        (s) => s.stressTest?.collisionProbTotal ?? 1,
      );
      const maxProb = Math.max(...probs);
      const anyPassedStress = probs.some((p) => p < RED_TEAM_PASS_THRESHOLD);
      const nominalSafe = body.baselineTelemetry.collisionProbTotal < 0.01;
      if (nominalSafe && maxProb < RED_TEAM_PASS_THRESHOLD) {
        overallStatus = "PASS";
      } else if (
        nominalSafe &&
        (maxProb < RED_TEAM_CONDITIONAL_THRESHOLD ||
          (anyPassedStress && maxProb < 0.35))
      ) {
        overallStatus = "CONDITIONAL_PASS";
      } else {
        overallStatus = "FAIL";
      }
    } else {
      overallStatus =
        body.baselineTelemetry.collisionProbTotal < 0.01
          ? "CONDITIONAL_PASS"
          : "FAIL";
    }

    const payload = RedTeamResponseSchema.parse({
      scenarios: enrichedScenarios,
      certificateSummary: parsedModel.certificateSummary,
      residualRiskNotes: parsedModel.residualRiskNotes,
      overallStatus,
      disclaimer: COMPLIANCE_DISCLAIMER,
      modelUsed: model,
    });

    return NextResponse.json(payload, {
      status: 200,
      headers: rateLimitHeaders(rateVerdict),
    });
  } catch (err) {
    return handleGeminiRouteError(err);
  }
}
