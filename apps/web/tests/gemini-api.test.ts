import { FunctionCallingConfigMode, Type, type GoogleGenAI } from "@google/genai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as compileConstraintsPost } from "@/app/api/gemini/compile-constraints/route";
import { POST as optimizeCorridorPost } from "@/app/api/gemini/optimize-corridor/route";
import { POST as planScenarioPost } from "@/app/api/gemini/plan-scenario/route";
import { POST as redTeamPost } from "@/app/api/gemini/red-team/route";
import {
  COMPLIANCE_SYSTEM_INSTRUCTION,
  DEFAULT_HOSTED_MAX_CALLS,
  HOSTED_QUOTA_KEY,
  SlidingWindowRateLimiter,
  __setGeminiClientFactoryForTests,
  buildSystemInstruction,
  geminiHostedQuotaLimiter,
  geminiRateLimiter,
  parseCanvasSnapshotBase64,
  parseModelJsonSafely,
  resolveGeminiApiKey,
} from "@/lib/gemini-client";
import {
  APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
  COMPILE_CONSTRAINTS_RESPONSE_SCHEMA,
  CompileConstraintsRequestSchema,
  CompiledConstraintsResponseSchema,
  OptimizeCorridorRequestSchema,
  OptimizeCorridorResponseSchema,
  PROPOSE_CANDIDATE_CORRIDORS_DECLARATION,
  PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
  RED_TEAM_RESPONSE_SCHEMA,
  RedTeamRequestSchema,
  RedTeamResponseSchema,
  VALID_PHI_MAX_DEG,
  VALID_PHI_MIN_DEG,
  VALID_THETA_MAX_DEG,
  VALID_THETA_MIN_DEG,
  clampSphericalEntry,
  extractProposeCorridorsFromResponse,
  normalizeObjectiveWeights,
  normalizePhiDeg,
} from "@/lib/gemini-schemas";

const VALID_TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const SAMPLE_TELEMETRY = {
  collisionProbTotal: 0.412,
  collisionProbByStructure: {
    "vessel-mca-m2": 0.398,
    "tract-cst": 0.014,
  },
  minDistanceP95Mm: -1.84,
  pathLengthMm: 67.3,
  dominantFailureFactor: "brain_shift" as const,
};

function makeJsonRequest(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.42",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("Gemini Schemas, Clamping & Compliance Helpers", () => {
  it("validates request schemas and rejects invalid payloads", () => {
    expect(
      CompileConstraintsRequestSchema.safeParse({
        prompt: "Keep 2mm safety margin under 6mm gravity shift",
        phantomId: "phantom-sylvian",
      }).success,
    ).toBe(true);

    expect(
      CompileConstraintsRequestSchema.safeParse({
        prompt: "hi", // too short (<3)
      }).success,
    ).toBe(false);

    expect(
      OptimizeCorridorRequestSchema.safeParse({
        phantomId: "phantom-skullbase",
        currentEntry: { thetaDeg: 74, phiDeg: 44 },
        telemetry: SAMPLE_TELEMETRY,
        iteration: 1,
        triedEntries: [{ thetaDeg: 74, phiDeg: 44, collisionProbTotal: 0.41 }],
      }).success,
    ).toBe(true);

    expect(
      OptimizeCorridorRequestSchema.safeParse({
        phantomId: "phantom-skullbase",
        currentEntry: { thetaDeg: 74, phiDeg: 44 },
        telemetry: SAMPLE_TELEMETRY,
        iteration: 4, // out of [1..3]
      }).success,
    ).toBe(false);

    expect(
      RedTeamRequestSchema.safeParse({
        phantomId: "phantom-ventricular",
        winningEntry: { thetaDeg: 28, phiDeg: 148 },
        baselineTelemetry: {
          ...SAMPLE_TELEMETRY,
          collisionProbTotal: 0.002,
          minDistanceP95Mm: 3.4,
          dominantFailureFactor: "none",
        },
        constraintsSummary: "Target <1% collision probability.",
      }).success,
    ).toBe(true);
  });

  it("exports valid @google/genai Type-based schemas and function declaration", () => {
    expect(COMPILE_CONSTRAINTS_RESPONSE_SCHEMA.type).toBe(Type.OBJECT);
    expect(COMPILE_CONSTRAINTS_RESPONSE_SCHEMA.required).toContain(
      "safetyMarginMm",
    );
    expect(RED_TEAM_RESPONSE_SCHEMA.type).toBe(Type.OBJECT);
    expect(RED_TEAM_RESPONSE_SCHEMA.required).toEqual([
      "scenarios",
      "certificateSummary",
      "residualRiskNotes",
    ]);
    expect(PROPOSE_CANDIDATE_CORRIDORS_DECLARATION.name).toBe(
      PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
    );
    expect(PROPOSE_CANDIDATE_CORRIDORS_DECLARATION.parameters?.type).toBe(
      Type.OBJECT,
    );
  });

  it("clamps spherical entry coordinates into upper hemisphere bounds [5, 82] x [-180, 180]", () => {
    const lowTheta = clampSphericalEntry({ thetaDeg: 0.5, phiDeg: 45 });
    expect(lowTheta.thetaDeg).toBe(VALID_THETA_MIN_DEG);
    expect(lowTheta.phiDeg).toBe(45);
    expect(lowTheta.wasAdjusted).toBe(true);

    const highTheta = clampSphericalEntry({ thetaDeg: 95, phiDeg: -200 });
    expect(highTheta.thetaDeg).toBe(VALID_THETA_MAX_DEG);
    expect(highTheta.phiDeg).toBe(160);
    expect(highTheta.wasAdjusted).toBe(true);

    const wrappedPhi = clampSphericalEntry({ thetaDeg: 32, phiDeg: 215 });
    expect(wrappedPhi.thetaDeg).toBe(32);
    expect(wrappedPhi.phiDeg).toBe(-145);
    expect(wrappedPhi.phiDeg).toBeGreaterThanOrEqual(VALID_PHI_MIN_DEG);
    expect(wrappedPhi.phiDeg).toBeLessThanOrEqual(VALID_PHI_MAX_DEG);

    expect(normalizePhiDeg(180)).toBe(180);
    expect(normalizePhiDeg(-180)).toBe(-180);

    const inBounds = clampSphericalEntry({ thetaDeg: 32, phiDeg: 46 });
    expect(inBounds.wasAdjusted).toBe(false);
  });

  it("normalizes objective weights to sum to 1.0", () => {
    const normalized = normalizeObjectiveWeights({
      safety: 6,
      pathLength: 2,
      clearance: 2,
    });
    expect(normalized.safety).toBeCloseTo(0.6, 3);
    expect(normalized.pathLength).toBeCloseTo(0.2, 3);
    expect(normalized.clearance).toBeCloseTo(0.2, 3);
    expect(
      normalized.safety + normalized.pathLength + normalized.clearance,
    ).toBeCloseTo(1.0, 3);
  });

  it("extracts function-calling candidates from response.functionCalls, clamps angles, and pads if <4", () => {
    const extracted = extractProposeCorridorsFromResponse(
      {
        functionCalls: [
          {
            name: PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
            args: {
              visualDiagnosis: "Red collision rays intersect vessel-mca-m2 below.",
              candidates: [
                { thetaDeg: 2, phiDeg: 200, rationale: "Very superior shift" },
                { thetaDeg: 30, phiDeg: 48, rationale: "Superior-anterior corridor" },
                { thetaDeg: 89, phiDeg: -195, rationale: "Low lateral test" },
              ],
            },
          },
        ],
      },
      { thetaDeg: 68, phiDeg: 18 },
    );

    expect(extracted.rawCandidateCount).toBe(3);
    expect(extracted.clampedAdjustments).toBe(2);
    expect(extracted.candidates).toHaveLength(4);
    expect(extracted.candidates[0]?.thetaDeg).toBe(5);
    expect(extracted.candidates[0]?.phiDeg).toBe(-160);
    expect(extracted.candidates[2]?.thetaDeg).toBe(82);
    expect(extracted.candidates[2]?.phiDeg).toBe(165);
    for (const c of extracted.candidates) {
      expect(c.thetaDeg).toBeGreaterThanOrEqual(5);
      expect(c.thetaDeg).toBeLessThanOrEqual(82);
      expect(c.phiDeg).toBeGreaterThanOrEqual(-180);
      expect(c.phiDeg).toBeLessThanOrEqual(180);
    }
  });

  it("extracts function-calling candidates from candidate parts fallback and throws if missing", () => {
    const extracted = extractProposeCorridorsFromResponse(
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
                    args: {
                      visualDiagnosis: "Failure cloud shifts downward onto carotid segment.",
                      candidates: [
                        { thetaDeg: 28, phiDeg: 66, rationale: "High frontal" },
                        { thetaDeg: 34, phiDeg: 58, rationale: "Mid frontal" },
                        { thetaDeg: 22, phiDeg: 72, rationale: "Steep anterior" },
                        { thetaDeg: 40, phiDeg: 80, rationale: "Anterior-medial" },
                      ],
                    },
                  },
                },
              ],
            },
          },
        ],
      },
      { thetaDeg: 74, phiDeg: 44 },
    );

    expect(extracted.candidates).toHaveLength(4);
    expect(extracted.clampedAdjustments).toBe(0);

    expect(() =>
      extractProposeCorridorsFromResponse(
        { text: "No tool called" },
        { thetaDeg: 74, phiDeg: 44 },
      ),
    ).toThrow(/propose_candidate_corridors/);
  });

  it("enforces mandatory hackathon compliance system prompt guardrails", () => {
    expect(COMPLIANCE_SYSTEM_INSTRUCTION).toMatch(/synthetic parametric/i);
    expect(COMPLIANCE_SYSTEM_INSTRUCTION).toMatch(/ZERO medical advice/i);
    expect(COMPLIANCE_SYSTEM_INSTRUCTION).toMatch(/ZERO clinical diagnosis/i);
    expect(COMPLIANCE_SYSTEM_INSTRUCTION).toMatch(/Not for Clinical Use/i);

    const combined = buildSystemInstruction("Propose 4 candidate angles.");
    expect(combined).toContain(COMPLIANCE_SYSTEM_INSTRUCTION);
    expect(combined).toContain("Propose 4 candidate angles.");
  });

  it("parses fenced JSON safely and validates base64 canvas snapshots", () => {
    const parsed = parseModelJsonSafely(
      "```json\n{\"safetyMarginMm\": 1.5, \"cannulaRadiusMm\": 1.5, \"brainShiftMeanMm\": 5.0, \"sigmaEntryMm\": 1.5, \"sigmaAngleDeg\": 1.0, \"targetCollisionProbMax\": 0.01, \"objectiveWeights\": {\"safety\": 0.7, \"pathLength\": 0.1, \"clearance\": 0.2}, \"rationale\": \"Ok\", \"modelUsed\": \"gemini-3.5-flash\"}\n```",
      CompiledConstraintsResponseSchema,
    );
    expect(parsed.safetyMarginMm).toBe(1.5);

    const snap = parseCanvasSnapshotBase64(
      `data:image/png;base64,${VALID_TINY_PNG_BASE64}`,
    );
    expect(snap).toEqual({
      mimeType: "image/png",
      data: VALID_TINY_PNG_BASE64,
    });

    expect(() => parseCanvasSnapshotBase64("not-valid-base64!!!")).toThrow();
  });
});

describe("SlidingWindowRateLimiter", () => {
  it("enforces sliding window limits per IP and recovers after window expiry", () => {
    const limiter = new SlidingWindowRateLimiter({
      maxRequests: 3,
      windowMs: 60_000,
    });

    const t0 = 1_000_000;
    expect(limiter.check("10.0.0.1", t0).allowed).toBe(true);
    expect(limiter.check("10.0.0.1", t0 + 1000).allowed).toBe(true);
    expect(limiter.check("10.0.0.1", t0 + 2000).allowed).toBe(true);

    const blocked = limiter.check("10.0.0.1", t0 + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Distinct IP is unaffected
    expect(limiter.check("10.0.0.2", t0 + 3000).allowed).toBe(true);

    // Once t0 slides out of the 60s window, request is allowed again
    const recovered = limiter.check("10.0.0.1", t0 + 60_001);
    expect(recovered.allowed).toBe(true);
  });
});

describe("Gemini API Route Handlers (No Live Network)", () => {
  const originalEnvKey = process.env.GEMINI_API_KEY;
  const originalEnvModel = process.env.GEMINI_MODEL;

  beforeEach(() => {
    geminiRateLimiter.reset();
    geminiHostedQuotaLimiter.reset();
    __setGeminiClientFactoryForTests(null);
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
  });

  afterEach(() => {
    geminiRateLimiter.reset();
    geminiHostedQuotaLimiter.reset();
    __setGeminiClientFactoryForTests(null);
    if (originalEnvKey !== undefined) {
      process.env.GEMINI_API_KEY = originalEnvKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
    if (originalEnvModel !== undefined) {
      process.env.GEMINI_MODEL = originalEnvModel;
    } else {
      delete process.env.GEMINI_MODEL;
    }
  });

  it("returns 400 on invalid JSON or Zod validation errors across all 3 routes", async () => {
    const r1 = await compileConstraintsPost(
      makeJsonRequest("http://localhost/api/gemini/compile-constraints", "{bad-json"),
    );
    expect(r1.status).toBe(400);
    expect((await r1.json()).code).toBe("INVALID_REQUEST");

    const r2 = await optimizeCorridorPost(
      makeJsonRequest("http://localhost/api/gemini/optimize-corridor", {
        phantomId: "unknown-phantom",
      }),
    );
    expect(r2.status).toBe(400);
    expect((await r2.json()).code).toBe("INVALID_REQUEST");

    const r3 = await redTeamPost(
      makeJsonRequest("http://localhost/api/gemini/red-team", {
        phantomId: "phantom-sylvian",
        winningEntry: { thetaDeg: 200, phiDeg: 0 }, // invalid theta > 90
      }),
    );
    expect(r3.status).toBe(400);
    expect((await r3.json()).code).toBe("INVALID_REQUEST");
  });

  it("returns 503 with clear English instructions when API key is missing", async () => {
    const r1 = await compileConstraintsPost(
      makeJsonRequest("http://localhost/api/gemini/compile-constraints", {
        prompt: "Maximize vessel clearance with 2mm safety margin",
        phantomId: "phantom-sylvian",
      }),
    );
    expect(r1.status).toBe(503);
    const json1 = await r1.json();
    expect(json1.code).toBe("MISSING_API_KEY");
    expect(json1.error).toMatch(/GEMINI_API_KEY/);
    expect(json1.error).toMatch(/X-Gemini-Api-Key/);

    const r2 = await optimizeCorridorPost(
      makeJsonRequest("http://localhost/api/gemini/optimize-corridor", {
        phantomId: "phantom-sylvian",
        currentEntry: { thetaDeg: 68, phiDeg: 18 },
        telemetry: SAMPLE_TELEMETRY,
        iteration: 1,
        triedEntries: [],
      }),
    );
    expect(r2.status).toBe(503);
    expect((await r2.json()).code).toBe("MISSING_API_KEY");

    const r3 = await redTeamPost(
      makeJsonRequest("http://localhost/api/gemini/red-team", {
        phantomId: "phantom-sylvian",
        winningEntry: { thetaDeg: 32, phiDeg: 46 },
        baselineTelemetry: {
          ...SAMPLE_TELEMETRY,
          collisionProbTotal: 0.002,
        },
        constraintsSummary: "Target < 1% risk",
      }),
    );
    expect(r3.status).toBe(503);
    expect((await r3.json()).code).toBe("MISSING_API_KEY");
  });

  it("resolves API key from env first, then X-Gemini-Api-Key header fallback", () => {
    const reqWithHeader = makeJsonRequest(
      "http://localhost/api/gemini/compile-constraints",
      {},
      { "X-Gemini-Api-Key": "AIzaSyFallbackTestKey12345" },
    );
    expect(resolveGeminiApiKey(reqWithHeader)).toBe("AIzaSyFallbackTestKey12345");

    process.env.GEMINI_API_KEY = "AIzaSyServerEnvKey99999";
    expect(resolveGeminiApiKey(reqWithHeader)).toBe("AIzaSyServerEnvKey99999");
  });

  it("returns 429 cleanly when sliding-window IP rate limit is exceeded", async () => {
    const ip = "198.51.100.77";
    for (let i = 0; i < 30; i++) {
      geminiRateLimiter.check(ip);
    }

    const res = await compileConstraintsPost(
      makeJsonRequest(
        "http://localhost/api/gemini/compile-constraints",
        {
          prompt: "Strict safety margin",
          phantomId: "phantom-sylvian",
        },
        { "x-forwarded-for": ip },
      ),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect((await res.json()).code).toBe("RATE_LIMITED");
  });

  it("enforces global hosted call cap (150/24h) while allowing session-only X-Gemini-Api-Key bypass", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyHostedServerKey12345";
    for (let i = 0; i < DEFAULT_HOSTED_MAX_CALLS; i++) {
      geminiHostedQuotaLimiter.check(HOSTED_QUOTA_KEY);
    }

    const capped = await compileConstraintsPost(
      makeJsonRequest(
        "http://localhost/api/gemini/compile-constraints",
        {
          prompt: "Maximize clearance",
          phantomId: "phantom-sylvian",
        },
        { "x-forwarded-for": "203.0.113.11" },
      ),
    );
    expect(capped.status).toBe(429);
    expect(capped.headers.get("X-Hosted-Quota-Remaining")).toBe("0");
    const cappedJson = await capped.json();
    expect(cappedJson.code).toBe("RATE_LIMITED");
    expect(cappedJson.error).toMatch(/Optional Gemini API Key/i);

    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        safetyMarginMm: 2.0,
        cannulaRadiusMm: 1.5,
        brainShiftMeanMm: 5.0,
        sigmaEntryMm: 1.5,
        sigmaAngleDeg: 1.0,
        targetCollisionProbMax: 0.01,
        objectiveWeights: { safety: 0.6, pathLength: 0.2, clearance: 0.2 },
        rationale: "BYOK fallback verified.",
      }),
    });
    let usedKey = "";
    __setGeminiClientFactoryForTests((key) => {
      usedKey = key;
      return { models: { generateContent } } as unknown as GoogleGenAI;
    });

    const byokRes = await compileConstraintsPost(
      makeJsonRequest(
        "http://localhost/api/gemini/compile-constraints",
        {
          prompt: "Maximize clearance",
          phantomId: "phantom-sylvian",
        },
        {
          "x-forwarded-for": "203.0.113.12",
          "X-Gemini-Api-Key": "AIzaSyJudgeOwnKey987654",
        },
      ),
    );
    expect(byokRes.status).toBe(200);
    expect(usedKey).toBe("AIzaSyJudgeOwnKey987654");
  });

  it("handles POST /api/gemini/compile-constraints with mocked @google/genai structured output", async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        safetyMarginMm: 2.2,
        cannulaRadiusMm: 1.5,
        brainShiftMeanMm: 6.5,
        sigmaEntryMm: 1.8,
        sigmaAngleDeg: 1.2,
        targetCollisionProbMax: 0.005,
        objectiveWeights: { safety: 7, pathLength: 1, clearance: 2 },
        rationale:
          "Increased radial safety buffer and gravity-shift allowance to prioritize vessel avoidance.",
      }),
    });

    __setGeminiClientFactoryForTests(
      () => ({ models: { generateContent } }) as unknown as GoogleGenAI,
    );

    const res = await compileConstraintsPost(
      makeJsonRequest(
        "http://localhost/api/gemini/compile-constraints",
        {
          prompt: "Prioritize vessel avoidance with 2.2mm margin under 6.5mm gravity shift",
          phantomId: "phantom-sylvian",
        },
        { "X-Gemini-Api-Key": "AIzaSyHeaderFallbackKey1234" },
      ),
    );

    expect(res.status).toBe(200);
    const data = CompiledConstraintsResponseSchema.parse(await res.json());
    expect(data.safetyMarginMm).toBe(2.2);
    expect(data.brainShiftMeanMm).toBe(6.5);
    expect(data.objectiveWeights.safety).toBeCloseTo(0.7, 3);
    expect(data.modelUsed).toBe("gemini-3.5-flash");

    expect(generateContent).toHaveBeenCalledTimes(1);
    const callArg = generateContent.mock.calls[0]?.[0];
    expect(callArg.config.responseMimeType).toBe("application/json");
    expect(callArg.config.responseSchema).toBe(
      COMPILE_CONSTRAINTS_RESPONSE_SCHEMA,
    );
    expect(callArg.config.systemInstruction).toContain(
      COMPLIANCE_SYSTEM_INSTRUCTION,
    );
  });

  it("handles POST /api/gemini/optimize-corridor with multimodal snapshot + Function Calling", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyServerTestKey12345";

    const generateContent = vi.fn().mockResolvedValue({
      functionCalls: [
        {
          name: PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
          args: {
            visualDiagnosis:
              "Red colliding rays drop downward under -Y gravity shift into vessel-mca-m2.",
            candidates: [
              {
                thetaDeg: 32,
                phiDeg: 46,
                rationale: "Steep superior-anterior corridor clearing MCA M2.",
              },
              {
                thetaDeg: 26,
                phiDeg: 54,
                rationale: "Higher frontal entry increasing vertical clearance.",
              },
              {
                thetaDeg: 3, // will be clamped to 5
                phiDeg: 38,
                rationale: "Near-vertex trajectory avoiding lateral vessels.",
              },
              {
                thetaDeg: 40,
                phiDeg: 210, // will wrap to -150
                rationale: "Alternate exploratory angle.",
              },
            ],
          },
        },
      ],
    });

    __setGeminiClientFactoryForTests(
      () => ({ models: { generateContent } }) as unknown as GoogleGenAI,
    );

    const res = await optimizeCorridorPost(
      makeJsonRequest("http://localhost/api/gemini/optimize-corridor", {
        phantomId: "phantom-sylvian",
        currentEntry: { thetaDeg: 68, phiDeg: 18 },
        telemetry: SAMPLE_TELEMETRY,
        canvasSnapshotBase64: `data:image/png;base64,${VALID_TINY_PNG_BASE64}`,
        iteration: 1,
        triedEntries: [{ thetaDeg: 68, phiDeg: 18, collisionProbTotal: 0.412 }],
      }),
    );

    expect(res.status).toBe(200);
    const data = OptimizeCorridorResponseSchema.parse(await res.json());
    expect(data.candidates).toHaveLength(4);
    expect(data.candidates[2]?.thetaDeg).toBe(5);
    expect(data.candidates[3]?.phiDeg).toBe(-150);
    expect(data.toolCallTrace.toolName).toBe("propose_candidate_corridors");
    expect(data.toolCallTrace.includedVisionSnapshot).toBe(true);
    expect(data.toolCallTrace.clampedAdjustments).toBe(2);

    const callArg = generateContent.mock.calls[0]?.[0];
    expect(callArg.config.toolConfig.functionCallingConfig.mode).toBe(
      FunctionCallingConfigMode.ANY,
    );
    expect(
      callArg.config.toolConfig.functionCallingConfig.allowedFunctionNames,
    ).toEqual(["propose_candidate_corridors"]);
    expect(callArg.config.systemInstruction).toContain(
      COMPLIANCE_SYSTEM_INSTRUCTION,
    );
    // Verify multimodal image part was attached
    const parts = callArg.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[1].inlineData).toEqual({
      mimeType: "image/png",
      data: VALID_TINY_PNG_BASE64,
    });
  });

  it("handles POST /api/gemini/red-team and executes server-side Monte Carlo verification", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyServerTestKey12345";

    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        scenarios: [
          {
            id: "redteam-lateral-shift",
            name: "Oblique Lateral Brain Shift + Elevated Magnitude",
            description:
              "Stresses the superior-anterior corridor with 8 mm oblique inferior-lateral shift.",
            perturbationOverrides: {
              sigmaEntryMm: 1.8,
              sigmaAngleDeg: 1.4,
              brainShiftMeanMm: 8.0,
              brainShiftVector: [0.4, -0.9, -0.15],
            },
          },
          {
            id: "redteam-2x-angular",
            name: "2x Angular Insertion Drift + Registration Noise",
            description:
              "Doubles angular dispersion and increases entry registration error to 2.5 mm.",
            perturbationOverrides: {
              sigmaEntryMm: 2.5,
              sigmaAngleDeg: 2.0,
              brainShiftMeanMm: 5.5,
              brainShiftVector: [0, -1, 0],
            },
          },
        ],
        certificateSummary:
          "Superior-anterior synthetic corridor (theta=32 deg, phi=46 deg) maintains strong geometric clearance against adversarial shift and angular error perturbations.",
        residualRiskNotes: [
          "Synthetic lateral ventricle lies medially; avoid shifting azimuth below 25 deg.",
          "Angular dispersion above 2.5 deg gradually narrows clearance near distal trajectory segment.",
        ],
      }),
    });

    __setGeminiClientFactoryForTests(
      () => ({ models: { generateContent } }) as unknown as GoogleGenAI,
    );

    const res = await redTeamPost(
      makeJsonRequest("http://localhost/api/gemini/red-team", {
        phantomId: "phantom-sylvian",
        winningEntry: { thetaDeg: 32, phiDeg: 46 },
        baselineTelemetry: {
          collisionProbTotal: 0.0,
          collisionProbByStructure: {},
          minDistanceP95Mm: 6.2,
          pathLengthMm: 79.4,
          dominantFailureFactor: "none",
        },
        constraintsSummary: "Target < 1% collision probability with 1.0mm safety margin.",
        baseParams: { numSamples: 2000, seed: 42 },
        runServerStressTest: true,
      }),
    );

    expect(res.status).toBe(200);
    const data = RedTeamResponseSchema.parse(await res.json());
    expect(data.scenarios).toHaveLength(2);
    expect(data.scenarios[0]?.stressTest).toBeDefined();
    expect(data.scenarios[1]?.stressTest).toBeDefined();
    expect(data.scenarios[0]?.stressTest?.numSamples).toBe(2000);
    expect(data.scenarios[0]?.stressTest?.collisionProbTotal).toBeGreaterThanOrEqual(0);
    expect(data.scenarios[0]?.stressTest?.collisionProbTotal).toBeLessThanOrEqual(1);
    expect(["PASS", "CONDITIONAL_PASS", "FAIL"]).toContain(data.overallStatus);
    expect(data.disclaimer).toMatch(/Synthetic Phantoms Only/i);
    expect(data.modelUsed).toBe("gemini-3.5-flash");

    const callArg = generateContent.mock.calls[0]?.[0];
    expect(callArg.config.responseMimeType).toBe("application/json");
    expect(callArg.config.responseSchema).toBe(RED_TEAM_RESPONSE_SCHEMA);
    expect(callArg.config.systemInstruction).toContain(
      COMPLIANCE_SYSTEM_INSTRUCTION,
    );
  });

  it("handles POST /api/gemini/plan-scenario with Vision + Function Calling + server Monro-Kellie & Surgery verification", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyPlanScenarioTestKey123";

    const generateContent = vi.fn().mockResolvedValue({
      functionCalls: [
        {
          name: APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
          args: {
            recommendedApproachId: "interhemispheric",
            intraOpCsfDrainageMl: 20,
            retractionIntensity: 0.22,
            headElevationDeg: 25,
            recommendedHeadPitchDeg: 15,
            recommendedHeadRollDeg: 0,
            recommendedPhaseIndex: 4,
            enforceFullGhostPhysics: true,
            visualSceneAudit:
              "Intraventricular mass dilates lateral ventricles; suboccipital corridor creates excessive trajectory depth.",
            ghostPhysicsAnalysis:
              "Skull confinement was ablated; restoring full Monro-Kellie Ghost Physics bounds gravity midline shift.",
            approachRationale:
              "Interhemispheric transcallosal approach minimizes cortical traversal and lowers peak retractor load.",
            riskMitigations: [
              "Restore full rigid skull and falx Ghost Physics constraints.",
              "Reduce retractor load to 0.22 to avoid cortical ischemia.",
              "Maintain 25 deg head elevation for stable post-op ICP.",
            ],
          },
        },
      ],
    });

    __setGeminiClientFactoryForTests(
      () => ({ models: { generateContent } }) as unknown as GoogleGenAI,
    );

    const res = await planScenarioPost(
      makeJsonRequest("http://localhost/api/gemini/plan-scenario", {
        pathologyId: "intraventricular_tumor",
        progression: 0.72,
        chronicityMonths: 12,
        edemaFactor: 0.5,
        meanArterialPressureMmHg: 90,
        approachId: "suboccipital",
        phaseIndex: 3,
        intraOpCsfDrainageMl: 34,
        retractionIntensity: 0.65,
        interventionFraction: 0.95,
        headElevationDeg: 10,
        postOpRecoveryDays: 7,
        headPitchDeg: 20,
        headRollDeg: -60,
        biomechPhysicsMask: 30, // Skull OFF (0x1e vs BIOMECH_PHYS_ALL 0x1f)!
        canvasSnapshotBase64: `data:image/png;base64,${VALID_TINY_PNG_BASE64}`,
      }),
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.plan.recommendedApproachId).toBe("interhemispheric");
    expect(data.toolTrace.physicsVerified).toBe(true);
    expect(data.toolTrace.hadVisualSnapshot).toBe(true);
    expect(data.toolTrace.approachChanged).toBe(true);
    expect(data.toolTrace.ghostPhysicsRestored).toBe(true);
    expect(data.plannedMetrics.overallSafetyScore).toBeGreaterThan(
      data.baselineMetrics.overallSafetyScore,
    );
    expect(data.plannedMetrics.peakRetractorPressureMmHg).toBeLessThan(
      data.baselineMetrics.peakRetractorPressureMmHg,
    );
    expect(data.plannedMetrics.biomechMidlineShiftMm).toBeLessThan(
      data.baselineMetrics.biomechMidlineShiftMm,
    );
  });
});
