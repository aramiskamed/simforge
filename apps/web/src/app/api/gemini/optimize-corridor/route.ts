import { FunctionCallingConfigMode, type Part } from "@google/genai";
import { NextResponse } from "next/server";
import { getPhantomById, sphericalToEntryPoint } from "@simforge/sim-core-ts";
import {
  GeminiRouteError,
  buildPhantomGeometryDigest,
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
  OptimizeCorridorRequestSchema,
  OptimizeCorridorResponseSchema,
  PROPOSE_CANDIDATE_CORRIDORS_DECLARATION,
  PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
  extractProposeCorridorsFromResponse,
} from "@/lib/gemini-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYSTEM_ROLE = [
  "You are an autonomous 3D trajectory geometry optimizer operating on a synthetic cranial phantom.",
  "Inspect the Monte Carlo collision telemetry, the phantom SDF structure coordinates, previously tried entries, and the attached 3D failure-cloud viewport snapshot (green lines = safe rays, red lines = colliding rays, red/coral capsules = vessels, cyan capsules = tracts, blue translucent volumes = ventricles, amber sphere = deep target).",
  "Your objective is to call the `propose_candidate_corridors` tool with exactly 4 diverse, well-spaced upper-hemisphere entry angles (thetaDeg in [5, 82], phiDeg in [-180, 180]) that steer decisively away from colliding structures to achieve collisionProbTotal < 0.01 (1%).",
  "Key spatial heuristic: when gravity brain shift (-Y) pushes low lateral trajectories (large thetaDeg ~65-80) downward into vessels or skull boundaries, decreasing thetaDeg toward [20, 45] (more superior entry) and adjusting azimuth phiDeg away from medial ventricles or posterior tracts dramatically increases clearance.",
  "Never repeat already-tried (thetaDeg, phiDeg) coordinates within 5 degrees unless refining around a promising low-risk entry.",
  "You MUST invoke `propose_candidate_corridors` directly.",
].join("\n");

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rateVerdict = enforceRateLimit(request);
    const body = await parseAndValidateRequest(
      request,
      OptimizeCorridorRequestSchema,
    );
    const snapshot = parseCanvasSnapshotBase64(body.canvasSnapshotBase64);
    const apiKey = resolveGeminiApiKey(request);

    const phantom = getPhantomById(body.phantomId);
    const currentEntry3D = sphericalToEntryPoint(
      body.currentEntry.thetaDeg,
      body.currentEntry.phiDeg,
      phantom.skullBoundary.radiusMm,
      phantom.skullBoundary.center,
    );

    const topCollisions = Object.entries(body.telemetry.collisionProbByStructure)
      .filter(([, prob]) => prob > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id, prob]) => `  - ${id}: ${(prob * 100).toFixed(2)}%`);

    const triedSummary =
      body.triedEntries.length > 0
        ? body.triedEntries
            .map(
              (entry, idx) =>
                `  ${idx + 1}. theta=${entry.thetaDeg.toFixed(1)} deg, phi=${entry.phiDeg.toFixed(1)} deg -> collisionProb=${(entry.collisionProbTotal * 100).toFixed(2)}%`,
            )
            .join("\n")
        : "  (none yet — this is the initial baseline entry)";

    const promptText = [
      buildPhantomGeometryDigest(body.phantomId),
      "",
      `Optimization Iteration: ${body.iteration} of 3`,
      `Current Entry: thetaDeg=${body.currentEntry.thetaDeg.toFixed(2)}, phiDeg=${body.currentEntry.phiDeg.toFixed(2)} -> 3D [${currentEntry3D.map((v) => v.toFixed(1)).join(", ")}] mm`,
      body.constraintsSummary
        ? `Active Constraints Summary: ${body.constraintsSummary}`
        : "",
      "",
      "Current Monte Carlo Telemetry:",
      `  - collisionProbTotal: ${(body.telemetry.collisionProbTotal * 100).toFixed(2)}% (${body.telemetry.collisionProbTotal.toFixed(4)})`,
      `  - minDistanceP95Mm: ${body.telemetry.minDistanceP95Mm.toFixed(2)} mm`,
      `  - pathLengthMm: ${body.telemetry.pathLengthMm.toFixed(2)} mm`,
      `  - dominantFailureFactor: ${body.telemetry.dominantFailureFactor}`,
      "  - Top colliding structures:",
      ...(topCollisions.length > 0 ? topCollisions : ["  - (none breached)"]),
      "",
      "Previously Tried Entries:",
      triedSummary,
      "",
      snapshot
        ? "An inline 3D viewport snapshot showing the current Monte Carlo trajectory cloud (red = colliding, green = safe) is attached. Inspect the spatial collision vector and invoke `propose_candidate_corridors` with 4 improved entry angles."
        : "No viewport snapshot attached; use the 3D phantom structure coordinates and telemetry to invoke `propose_candidate_corridors` with 4 improved entry angles.",
    ]
      .filter((line) => line !== "")
      .join("\n");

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
        temperature: 0.35,
        tools: [
          {
            functionDeclarations: [PROPOSE_CANDIDATE_CORRIDORS_DECLARATION],
          },
        ],
        toolConfig: {
          functionCallingConfig: {
            mode: FunctionCallingConfigMode.ANY,
            allowedFunctionNames: [PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME],
          },
        },
      },
    });

    let extracted;
    try {
      extracted = extractProposeCorridorsFromResponse(
        response,
        body.currentEntry,
      );
    } catch (extractErr) {
      throw new GeminiRouteError({
        status: 502,
        code: "INVALID_MODEL_OUTPUT",
        message:
          extractErr instanceof Error
            ? extractErr.message
            : "Failed to extract candidate corridors from Gemini tool call.",
      });
    }

    const payload = OptimizeCorridorResponseSchema.parse({
      candidates: extracted.candidates,
      visualDiagnosis: extracted.visualDiagnosis,
      toolCallTrace: {
        toolName: PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
        iteration: body.iteration,
        timestampIso: new Date().toISOString(),
        modelUsed: model,
        includedVisionSnapshot: snapshot !== null,
        rawCandidateCount: extracted.rawCandidateCount,
        clampedAdjustments: extracted.clampedAdjustments,
        arguments: extracted.rawArgs,
      },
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
