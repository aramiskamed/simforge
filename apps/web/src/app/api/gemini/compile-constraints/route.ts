import { NextResponse } from "next/server";
import { getPhantomById } from "@simforge/sim-core-ts";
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
  COMPILE_CONSTRAINTS_RESPONSE_SCHEMA,
  CompiledConstraintsModelOutputSchema,
  CompiledConstraintsResponseSchema,
  CompileConstraintsRequestSchema,
  clampNumber,
  normalizeObjectiveWeights,
  roundTo,
} from "@/lib/gemini-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_ROLE = [
  "Compile natural-language robotics trajectory goals into strict numeric geometry and stochastic perturbation bounds.",
  "Always respect safe numerical ranges:",
  "- safetyMarginMm: [0.2, 8.0] (default 1.0)",
  "- cannulaRadiusMm: [0.5, 4.0] (default 1.5)",
  "- brainShiftMeanMm: [0.0, 15.0] (default 5.0)",
  "- sigmaEntryMm: [0.1, 6.0] (default 1.5)",
  "- sigmaAngleDeg: [0.1, 5.0] (default 1.0)",
  "- targetCollisionProbMax: [0.001, 0.25] (default 0.01 for <1%)",
  "- objectiveWeights: safety, pathLength, clearance non-negative and summing to 1.0.",
  "Output strictly valid JSON matching the provided responseSchema.",
].join("\n");

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rateVerdict = enforceRateLimit(request);
    const body = await parseAndValidateRequest(
      request,
      CompileConstraintsRequestSchema,
    );
    const apiKey = resolveGeminiApiKey(request);

    const phantom = getPhantomById(body.phantomId);
    const baseline = {
      safetyMarginMm:
        body.currentParams?.safetyMarginMm ?? phantom.defaultParams.safetyMarginMm,
      cannulaRadiusMm:
        body.currentParams?.cannulaRadiusMm ?? phantom.defaultParams.cannulaRadiusMm,
      brainShiftMeanMm:
        body.currentParams?.brainShiftMeanMm ??
        phantom.defaultParams.brainShiftMeanMm,
      sigmaEntryMm:
        body.currentParams?.sigmaEntryMm ?? phantom.defaultParams.sigmaEntryMm,
      sigmaAngleDeg:
        body.currentParams?.sigmaAngleDeg ?? phantom.defaultParams.sigmaAngleDeg,
    };

    const userPrompt = [
      buildPhantomGeometryDigest(body.phantomId),
      "",
      "Current Baseline Simulation Parameters:",
      JSON.stringify(baseline, null, 2),
      "",
      `User Robotics Geometry Goal: "${body.prompt}"`,
      "",
      "Translate the user's goal into compiled numeric parameters and normalized objective weights (safety + pathLength + clearance = 1.0).",
    ].join("\n");

    const model = getGeminiModel();
    const ai = createGeminiClient(apiKey);

    const response = await ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction: buildSystemInstruction(SYSTEM_ROLE),
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: COMPILE_CONSTRAINTS_RESPONSE_SCHEMA,
      },
    });

    const parsedModelOutput = parseModelJsonSafely(
      response.text,
      CompiledConstraintsModelOutputSchema,
    );

    const normalizedPayload = CompiledConstraintsResponseSchema.parse({
      safetyMarginMm: roundTo(clampNumber(parsedModelOutput.safetyMarginMm, 0.2, 8.0), 2),
      cannulaRadiusMm: roundTo(clampNumber(parsedModelOutput.cannulaRadiusMm, 0.5, 4.0), 2),
      brainShiftMeanMm: roundTo(clampNumber(parsedModelOutput.brainShiftMeanMm, 0.0, 15.0), 2),
      sigmaEntryMm: roundTo(clampNumber(parsedModelOutput.sigmaEntryMm, 0.1, 6.0), 2),
      sigmaAngleDeg: roundTo(clampNumber(parsedModelOutput.sigmaAngleDeg, 0.1, 5.0), 2),
      targetCollisionProbMax: roundTo(
        clampNumber(parsedModelOutput.targetCollisionProbMax, 0.001, 0.25),
        4,
      ),
      objectiveWeights: normalizeObjectiveWeights(
        parsedModelOutput.objectiveWeights,
      ),
      rationale: parsedModelOutput.rationale,
      modelUsed: model,
    });

    return NextResponse.json(normalizedPayload, {
      status: 200,
      headers: rateLimitHeaders(rateVerdict),
    });
  } catch (err) {
    return handleGeminiRouteError(err);
  }
}
