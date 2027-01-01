import { Type, type FunctionDeclaration, type Schema } from "@google/genai";
import { z } from "zod";

/**
 * Valid spherical angle bounds for the upper cranial phantom hemisphere.
 * - thetaDeg: polar angle from +Y superior vertex in [5, 82] degrees
 *   (avoids vertex singularity and basal skull rim).
 * - phiDeg: azimuth angle in the XZ plane in [-180, 180] degrees.
 */
export const VALID_THETA_MIN_DEG = 5;
export const VALID_THETA_MAX_DEG = 82;
export const VALID_PHI_MIN_DEG = -180;
export const VALID_PHI_MAX_DEG = 180;

export const PhantomIdSchema = z.enum([
  "phantom-sylvian",
  "phantom-skullbase",
  "phantom-ventricular",
]);

export const FailureFactorSchema = z.enum([
  "brain_shift",
  "entry_registration",
  "angular_error",
  "nominal_geometry",
  "none",
]);

export const Vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);

export const SphericalEntryInputSchema = z.object({
  thetaDeg: z.number().finite().min(0).max(90),
  phiDeg: z.number().finite().min(-360).max(360),
});

export const ClampedSphericalEntrySchema = z.object({
  thetaDeg: z.number().finite().min(VALID_THETA_MIN_DEG).max(VALID_THETA_MAX_DEG),
  phiDeg: z.number().finite().min(VALID_PHI_MIN_DEG).max(VALID_PHI_MAX_DEG),
});

export const CompactTelemetrySchema = z.object({
  collisionProbTotal: z.number().finite().min(0).max(1),
  collisionProbByStructure: z.record(z.string(), z.number().finite().min(0).max(1)),
  minDistanceP95Mm: z.number().finite(),
  pathLengthMm: z.number().finite().positive(),
  dominantFailureFactor: FailureFactorSchema,
});

export type CompactTelemetry = z.infer<typeof CompactTelemetrySchema>;

// ---------------------------------------------------------------------------
// Geometry clamping & normalization helpers
// ---------------------------------------------------------------------------

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Normalize an azimuth angle in degrees into [-180, 180], preserving +180 exactly.
 */
export function normalizePhiDeg(phiDeg: number): number {
  if (!Number.isFinite(phiDeg)) return 0;
  if (phiDeg === 180 || phiDeg === -180) return phiDeg;
  let wrapped = ((((phiDeg + 180) % 360) + 360) % 360) - 180;
  if (Object.is(wrapped, -0)) wrapped = 0;
  return clampNumber(roundTo(wrapped, 2), VALID_PHI_MIN_DEG, VALID_PHI_MAX_DEG);
}

/**
 * Clamp spherical entry coordinates to the valid upper-hemisphere corridor domain:
 * thetaDeg in [5, 82], phiDeg in [-180, 180].
 */
export function clampSphericalEntry(entry: {
  thetaDeg: number;
  phiDeg: number;
}): { thetaDeg: number; phiDeg: number; wasAdjusted: boolean } {
  const rawTheta = Number.isFinite(entry.thetaDeg) ? entry.thetaDeg : 35;
  const rawPhi = Number.isFinite(entry.phiDeg) ? entry.phiDeg : 0;

  const thetaDeg = roundTo(
    clampNumber(rawTheta, VALID_THETA_MIN_DEG, VALID_THETA_MAX_DEG),
    2,
  );
  const phiDeg = normalizePhiDeg(rawPhi);

  const wasAdjusted =
    Math.abs(thetaDeg - rawTheta) > 1e-6 || Math.abs(phiDeg - rawPhi) > 1e-6;

  return { thetaDeg, phiDeg, wasAdjusted };
}

/**
 * Normalize a 3D direction vector to unit length, falling back to [0, -1, 0] (downward gravity).
 */
export function normalizeDirectionVec3(
  vec: [number, number, number],
): [number, number, number] {
  const [x, y, z] = vec;
  const len = Math.sqrt(x * x + y * y + z * z);
  if (!Number.isFinite(len) || len < 1e-6) {
    return [0, -1, 0];
  }
  return [roundTo(x / len, 4), roundTo(y / len, 4), roundTo(z / len, 4)];
}

/**
 * Normalize objective weights so safety + pathLength + clearance sums cleanly to 1.0.
 */
export function normalizeObjectiveWeights(weights: {
  safety: number;
  pathLength: number;
  clearance: number;
}): { safety: number; pathLength: number; clearance: number } {
  const s = Math.max(0, Number.isFinite(weights.safety) ? weights.safety : 0);
  const p = Math.max(0, Number.isFinite(weights.pathLength) ? weights.pathLength : 0);
  const c = Math.max(0, Number.isFinite(weights.clearance) ? weights.clearance : 0);
  const sum = s + p + c;
  if (sum <= 1e-9) {
    return { safety: 0.65, pathLength: 0.15, clearance: 0.2 };
  }
  const safety = roundTo(s / sum, 3);
  const pathLength = roundTo(p / sum, 3);
  const clearance = roundTo(Math.max(0, 1 - safety - pathLength), 3);
  return { safety, pathLength, clearance };
}

// ---------------------------------------------------------------------------
// 1. POST /api/gemini/compile-constraints
// ---------------------------------------------------------------------------

export const CompileConstraintsRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Constraint prompt must be at least 3 characters.")
    .max(2000, "Constraint prompt must be at most 2000 characters."),
  phantomId: PhantomIdSchema.optional().default("phantom-sylvian"),
  currentParams: z
    .object({
      safetyMarginMm: z.number().finite().min(0).max(10).optional(),
      cannulaRadiusMm: z.number().finite().min(0.2).max(5).optional(),
      brainShiftMeanMm: z.number().finite().min(0).max(20).optional(),
      sigmaEntryMm: z.number().finite().min(0).max(10).optional(),
      sigmaAngleDeg: z.number().finite().min(0).max(10).optional(),
    })
    .optional(),
});

export type CompileConstraintsRequest = z.infer<
  typeof CompileConstraintsRequestSchema
>;

export const ObjectiveWeightsSchema = z.object({
  safety: z.number().finite().min(0).max(1),
  pathLength: z.number().finite().min(0).max(1),
  clearance: z.number().finite().min(0).max(1),
});

/**
 * Raw model output schema parsed before deterministic numeric clamping and weight normalization.
 * Allows finite unnormalized weights (e.g. 70/10/20) so the server can normalize cleanly
 * before validating against the strict `CompiledConstraintsResponseSchema`.
 */
export const CompiledConstraintsModelOutputSchema = z.object({
  safetyMarginMm: z.number().finite(),
  cannulaRadiusMm: z.number().finite(),
  brainShiftMeanMm: z.number().finite(),
  sigmaEntryMm: z.number().finite(),
  sigmaAngleDeg: z.number().finite(),
  targetCollisionProbMax: z.number().finite(),
  objectiveWeights: z.object({
    safety: z.number().finite().min(0),
    pathLength: z.number().finite().min(0),
    clearance: z.number().finite().min(0),
  }),
  rationale: z.string().trim().min(1).max(1200),
});

export const CompiledConstraintsResponseSchema = z.object({
  safetyMarginMm: z.number().finite().min(0.2).max(8.0),
  cannulaRadiusMm: z.number().finite().min(0.5).max(4.0),
  brainShiftMeanMm: z.number().finite().min(0).max(15.0),
  sigmaEntryMm: z.number().finite().min(0.1).max(6.0),
  sigmaAngleDeg: z.number().finite().min(0.1).max(5.0),
  targetCollisionProbMax: z.number().finite().min(0.001).max(0.25),
  objectiveWeights: ObjectiveWeightsSchema,
  rationale: z.string().trim().min(1).max(1200),
  modelUsed: z.string().min(1),
});

export type CompiledConstraintsResponse = z.infer<
  typeof CompiledConstraintsResponseSchema
>;

export const COMPILE_CONSTRAINTS_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  description:
    "Compiled numeric robotics geometry bounds and stochastic perturbation parameters for synthetic phantom corridor optimization.",
  properties: {
    safetyMarginMm: {
      type: Type.NUMBER,
      description: "Additional radial safety clearance buffer around avoidance structures in mm (0.2 to 8.0).",
    },
    cannulaRadiusMm: {
      type: Type.NUMBER,
      description: "Synthetic probe or cannula outer radius in mm (0.5 to 4.0).",
    },
    brainShiftMeanMm: {
      type: Type.NUMBER,
      description: "Mean magnitude of gravity-induced tissue displacement in mm (0.0 to 15.0).",
    },
    sigmaEntryMm: {
      type: Type.NUMBER,
      description: "Standard deviation of 3D entry registration error in mm (0.1 to 6.0).",
    },
    sigmaAngleDeg: {
      type: Type.NUMBER,
      description: "Standard deviation of angular insertion alignment error in degrees (0.1 to 5.0).",
    },
    targetCollisionProbMax: {
      type: Type.NUMBER,
      description: "Maximum acceptable stochastic collision probability fraction in [0.001, 0.25] (default 0.01 for <1%).",
    },
    objectiveWeights: {
      type: Type.OBJECT,
      description: "Normalized multi-objective weights summing to 1.0.",
      properties: {
        safety: {
          type: Type.NUMBER,
          description: "Weight on minimizing collision probability [0, 1].",
        },
        pathLength: {
          type: Type.NUMBER,
          description: "Weight on keeping trajectory length short [0, 1].",
        },
        clearance: {
          type: Type.NUMBER,
          description: "Weight on maximizing 95th-percentile minimum SDF clearance [0, 1].",
        },
      },
      required: ["safety", "pathLength", "clearance"],
    },
    rationale: {
      type: Type.STRING,
      description:
        "Brief engineering explanation of how the natural-language robotics goal was mapped to numeric parameters.",
    },
  },
  required: [
    "safetyMarginMm",
    "cannulaRadiusMm",
    "brainShiftMeanMm",
    "sigmaEntryMm",
    "sigmaAngleDeg",
    "targetCollisionProbMax",
    "objectiveWeights",
    "rationale",
  ],
};

// ---------------------------------------------------------------------------
// 2. POST /api/gemini/optimize-corridor
// ---------------------------------------------------------------------------

export const TriedEntrySchema = z.object({
  thetaDeg: z.number().finite(),
  phiDeg: z.number().finite(),
  collisionProbTotal: z.number().finite().min(0).max(1),
});

export const OptimizeCorridorRequestSchema = z.object({
  phantomId: PhantomIdSchema,
  currentEntry: SphericalEntryInputSchema,
  telemetry: CompactTelemetrySchema,
  canvasSnapshotBase64: z.string().max(8_000_000).optional(),
  iteration: z.number().int().min(1).max(3),
  triedEntries: z.array(TriedEntrySchema).max(32).optional().default([]),
  constraintsSummary: z.string().max(1200).optional(),
});

export type OptimizeCorridorRequest = z.infer<
  typeof OptimizeCorridorRequestSchema
>;

export const ProposedCandidateSchema = ClampedSphericalEntrySchema.extend({
  rationale: z.string().trim().min(1).max(500),
});

export type ProposedCandidate = z.infer<typeof ProposedCandidateSchema>;

export const ToolCallTraceSchema = z.object({
  toolName: z.literal("propose_candidate_corridors"),
  iteration: z.number().int().min(1).max(3),
  timestampIso: z.string(),
  modelUsed: z.string().min(1),
  includedVisionSnapshot: z.boolean(),
  rawCandidateCount: z.number().int().min(0),
  clampedAdjustments: z.number().int().min(0),
  arguments: z.object({
    visualDiagnosis: z.string(),
    candidates: z.array(
      z.object({
        thetaDeg: z.number(),
        phiDeg: z.number(),
        rationale: z.string(),
      }),
    ),
  }),
});

export type ToolCallTrace = z.infer<typeof ToolCallTraceSchema>;

export const OptimizeCorridorResponseSchema = z.object({
  candidates: z.array(ProposedCandidateSchema).length(4),
  visualDiagnosis: z.string().trim().min(1).max(1500),
  toolCallTrace: ToolCallTraceSchema,
  modelUsed: z.string().min(1),
});

export type OptimizeCorridorResponse = z.infer<
  typeof OptimizeCorridorResponseSchema
>;

export const PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME =
  "propose_candidate_corridors" as const;

export const PROPOSE_CANDIDATE_CORRIDORS_DECLARATION: FunctionDeclaration = {
  name: PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
  description:
    "Propose exactly 4 distinct candidate spherical entry angles (thetaDeg, phiDeg) on the synthetic cranial upper hemisphere to reduce stochastic Monte Carlo collision probability below 1% while avoiding the observed 3D collision structures and previously tried entries.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      visualDiagnosis: {
        type: Type.STRING,
        description:
          "Concise spatial diagnosis of what the 3D failure cloud snapshot and Monte Carlo telemetry reveal about which avoidance structures are being breached and along which direction.",
      },
      candidates: {
        type: Type.ARRAY,
        description:
          "Exactly 4 distinct candidate entry coordinates on the upper hemisphere. thetaDeg must be in [5, 82] (smaller theta = more superior/vertical). phiDeg must be in [-180, 180] (0=+X right, 90=+Z anterior, -90=-Z posterior, +-180=-X left).",
        items: {
          type: Type.OBJECT,
          properties: {
            thetaDeg: {
              type: Type.NUMBER,
              description: "Polar angle from superior +Y axis in degrees, strictly within [5, 82].",
            },
            phiDeg: {
              type: Type.NUMBER,
              description: "Azimuth angle in XZ plane in degrees, strictly within [-180, 180].",
            },
            rationale: {
              type: Type.STRING,
              description:
                "Short geometric explanation of how this entry angle steers clear of the colliding avoidance structure(s).",
            },
          },
          required: ["thetaDeg", "phiDeg", "rationale"],
        },
      },
    },
    required: ["visualDiagnosis", "candidates"],
  },
};

/**
 * Raw shape expected from Gemini function calling before angle clamping and 4-slot normalization.
 */
const RawCandidateArgSchema = z.object({
  thetaDeg: z.coerce.number().finite(),
  phiDeg: z.coerce.number().finite(),
  rationale: z.string().trim().min(1).max(500).catch("Geometric angular shift away from collision envelope."),
});

const RawFunctionArgsSchema = z.object({
  visualDiagnosis: z
    .string()
    .trim()
    .min(1)
    .max(1500)
    .catch("Observed collision envelope intersecting primary avoidance structure under stochastic shift."),
  candidates: z.array(RawCandidateArgSchema).default([]),
});

export interface ExtractedToolCandidates {
  visualDiagnosis: string;
  candidates: ProposedCandidate[];
  rawCandidateCount: number;
  clampedAdjustments: number;
  rawArgs: {
    visualDiagnosis: string;
    candidates: Array<{ thetaDeg: number; phiDeg: number; rationale: string }>;
  };
}

interface MinimalFunctionCall {
  name?: string;
  args?: Record<string, unknown>;
}

interface MinimalGenerateContentResponse {
  functionCalls?: MinimalFunctionCall[];
  candidates?: Array<{
    content?: {
      parts?: Array<{
        functionCall?: MinimalFunctionCall;
        text?: string;
      }>;
    };
  }>;
  text?: string;
}

/**
 * Deterministic fallback candidate offsets used ONLY if Gemini returns fewer than 4
 * valid candidates in its function call arguments, ensuring the 4-candidate API contract
 * never fails downstream worker fan-out.
 */
const FALLBACK_EXPLORATION_OFFSETS: ReadonlyArray<{
  dTheta: number;
  dPhi: number;
  note: string;
}> = [
  { dTheta: -22, dPhi: 20, note: "Superior-anterior angular offset to elevate corridor above lower structures." },
  { dTheta: -30, dPhi: -18, note: "Superior-posterior angular offset to increase vertical clearance." },
  { dTheta: -14, dPhi: 38, note: "Anterior azimuthal sweep away from lateral vascular plane." },
  { dTheta: -36, dPhi: 5, note: "High superior-vertex approach minimizing gravity-shift intersection." },
];

/**
 * Extract, validate, clamp, and normalize the `propose_candidate_corridors` tool call
 * from a `@google/genai` `GenerateContentResponse`.
 */
export function extractProposeCorridorsFromResponse(
  response: MinimalGenerateContentResponse,
  currentEntry: { thetaDeg: number; phiDeg: number },
): ExtractedToolCandidates {
  let matchedCall: MinimalFunctionCall | undefined;

  if (Array.isArray(response.functionCalls)) {
    matchedCall = response.functionCalls.find(
      (fc) => fc.name === PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME,
    );
  }

  if (!matchedCall && Array.isArray(response.candidates)) {
    for (const cand of response.candidates) {
      const parts = cand.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part.functionCall?.name === PROPOSE_CANDIDATE_CORRIDORS_TOOL_NAME) {
          matchedCall = part.functionCall;
          break;
        }
      }
      if (matchedCall) break;
    }
  }

  if (!matchedCall || !matchedCall.args || typeof matchedCall.args !== "object") {
    throw new Error(
      "Gemini response did not invoke the required `propose_candidate_corridors` tool.",
    );
  }

  const parsed = RawFunctionArgsSchema.safeParse(matchedCall.args);
  if (!parsed.success) {
    throw new Error(
      `Malformed arguments for \`propose_candidate_corridors\`: ${parsed.error.message}`,
    );
  }

  const rawCandidates = parsed.data.candidates;
  const rawCandidateCount = rawCandidates.length;
  let clampedAdjustments = 0;

  const normalized: ProposedCandidate[] = [];
  for (const raw of rawCandidates) {
    if (normalized.length >= 4) break;
    const clamped = clampSphericalEntry({
      thetaDeg: raw.thetaDeg,
      phiDeg: raw.phiDeg,
    });
    if (clamped.wasAdjusted) {
      clampedAdjustments += 1;
    }
    normalized.push({
      thetaDeg: clamped.thetaDeg,
      phiDeg: clamped.phiDeg,
      rationale: raw.rationale,
    });
  }

  // Pad deterministically if model returned fewer than 4 candidates
  let fallbackIdx = 0;
  while (normalized.length < 4 && fallbackIdx < FALLBACK_EXPLORATION_OFFSETS.length) {
    const offset = FALLBACK_EXPLORATION_OFFSETS[fallbackIdx]!;
    fallbackIdx += 1;
    const clamped = clampSphericalEntry({
      thetaDeg: currentEntry.thetaDeg + offset.dTheta,
      phiDeg: currentEntry.phiDeg + offset.dPhi,
    });
    normalized.push({
      thetaDeg: clamped.thetaDeg,
      phiDeg: clamped.phiDeg,
      rationale: offset.note,
    });
  }

  return {
    visualDiagnosis: parsed.data.visualDiagnosis,
    candidates: normalized,
    rawCandidateCount,
    clampedAdjustments,
    rawArgs: {
      visualDiagnosis: parsed.data.visualDiagnosis,
      candidates: normalized.map((c) => ({
        thetaDeg: c.thetaDeg,
        phiDeg: c.phiDeg,
        rationale: c.rationale,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// 3. POST /api/gemini/red-team
// ---------------------------------------------------------------------------

export const RedTeamRequestSchema = z.object({
  phantomId: PhantomIdSchema,
  winningEntry: SphericalEntryInputSchema,
  baselineTelemetry: CompactTelemetrySchema,
  constraintsSummary: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .default("Pre-clinical synthetic phantom corridor targeting <1% stochastic collision probability."),
  baseParams: z
    .object({
      cannulaRadiusMm: z.number().finite().min(0.5).max(4.0).optional(),
      safetyMarginMm: z.number().finite().min(0.2).max(8.0).optional(),
      numSamples: z.number().int().min(500).max(10000).optional(),
      sigmaEntryMm: z.number().finite().min(0.1).max(6.0).optional(),
      sigmaAngleDeg: z.number().finite().min(0.1).max(5.0).optional(),
      brainShiftMeanMm: z.number().finite().min(0).max(15.0).optional(),
      brainShiftVector: Vec3Schema.optional(),
      seed: z.number().int().optional(),
    })
    .optional(),
  runServerStressTest: z.boolean().optional().default(true),
});

export type RedTeamRequest = z.infer<typeof RedTeamRequestSchema>;

export const RedTeamPerturbationOverridesSchema = z.object({
  sigmaEntryMm: z.number().finite().min(0.1).max(8.0),
  sigmaAngleDeg: z.number().finite().min(0.1).max(6.0),
  brainShiftMeanMm: z.number().finite().min(0).max(20.0),
  brainShiftVector: Vec3Schema,
  safetyMarginMm: z.number().finite().min(0.2).max(8.0).optional(),
});

export const RedTeamStressTestMetricsSchema = z.object({
  numSamples: z.number().int().positive(),
  seed: z.number().int(),
  collisionProbTotal: z.number().finite().min(0).max(1),
  collisionProbByStructure: z.record(z.string(), z.number().finite().min(0).max(1)),
  minDistanceP95Mm: z.number().finite(),
  pathLengthMm: z.number().finite().positive(),
  dominantFailureFactor: FailureFactorSchema,
  elapsedMs: z.number().finite().nonnegative(),
  passed: z.boolean(),
});

export const RedTeamScenarioOutputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(600),
  perturbationOverrides: RedTeamPerturbationOverridesSchema,
  stressTest: RedTeamStressTestMetricsSchema.optional(),
});

/**
 * Raw model output schema parsed before deterministic clamping and direction-vector normalization.
 */
export const RedTeamModelOutputSchema = z.object({
  scenarios: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(160),
        description: z.string().trim().min(1).max(600),
        perturbationOverrides: z.object({
          sigmaEntryMm: z.number().finite(),
          sigmaAngleDeg: z.number().finite(),
          brainShiftMeanMm: z.number().finite(),
          brainShiftVector: Vec3Schema,
          safetyMarginMm: z.number().finite().optional(),
        }),
      }),
    )
    .length(2),
  certificateSummary: z.string().trim().min(1).max(2000),
  residualRiskNotes: z.array(z.string().trim().min(1).max(500)).min(1).max(6),
});

export const RedTeamResponseSchema = z.object({
  scenarios: z.array(RedTeamScenarioOutputSchema).length(2),
  certificateSummary: z.string().trim().min(1).max(2000),
  residualRiskNotes: z.array(z.string().trim().min(1).max(500)).min(1).max(6),
  overallStatus: z.enum(["PASS", "CONDITIONAL_PASS", "FAIL"]),
  disclaimer: z.string().min(1),
  modelUsed: z.string().min(1),
});

export type RedTeamResponse = z.infer<typeof RedTeamResponseSchema>;

export const RED_TEAM_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  description:
    "Two adversarial worst-case physical perturbation scenarios and a Geometric Robustness Certificate narrative for a synthetic phantom corridor.",
  properties: {
    scenarios: {
      type: Type.ARRAY,
      description:
        "Exactly 2 distinct adversarial physical perturbation scenarios (e.g., lateral/oblique tissue shift + 2x angular drift, or severe registration drift + elevated brain shift).",
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "Short identifier such as redteam-lateral-shift or redteam-angular-drift.",
          },
          name: {
            type: Type.STRING,
            description: "Concise engineering title of the adversarial perturbation stress scenario.",
          },
          description: {
            type: Type.STRING,
            description: "Why this perturbation stresses the winning corridor geometry.",
          },
          perturbationOverrides: {
            type: Type.OBJECT,
            properties: {
              sigmaEntryMm: {
                type: Type.NUMBER,
                description: "Adversarial entry registration error std dev in mm (0.1 to 8.0).",
              },
              sigmaAngleDeg: {
                type: Type.NUMBER,
                description: "Adversarial angular error std dev in degrees (0.1 to 6.0).",
              },
              brainShiftMeanMm: {
                type: Type.NUMBER,
                description: "Adversarial mean tissue shift magnitude in mm (0.0 to 20.0).",
              },
              brainShiftVector: {
                type: Type.ARRAY,
                description: "3-element unit-like shift direction vector [gx, gy, gz].",
                items: { type: Type.NUMBER },
              },
              safetyMarginMm: {
                type: Type.NUMBER,
                description: "Optional safety clearance margin override in mm (0.2 to 8.0).",
              },
            },
            required: [
              "sigmaEntryMm",
              "sigmaAngleDeg",
              "brainShiftMeanMm",
              "brainShiftVector",
            ],
          },
        },
        required: ["id", "name", "description", "perturbationOverrides"],
      },
    },
    certificateSummary: {
      type: Type.STRING,
      description:
        "Formal engineering summary of the Geometric Robustness Certificate for this synthetic phantom trajectory.",
    },
    residualRiskNotes: {
      type: Type.ARRAY,
      description: "2 to 4 concise engineering bullets noting residual geometric sensitivities.",
      items: { type: Type.STRING },
    },
  },
  required: ["scenarios", "certificateSummary", "residualRiskNotes"],
};

// ---------------------------------------------------------------------------
// 4. POST /api/gemini/plan-scenario (Stages 3-5 Vision + Function Calling + Physics Verifier)
// ---------------------------------------------------------------------------

export const PathologyIdSchema = z.enum([
  "none",
  "tuberculum_meningioma",
  "intraventricular_tumor",
  "acoma_aneurysm",
  "moyamoya_vasculopathy",
]);

export const SurgicalApproachIdSchema = z.enum([
  "pterional",
  "supraorbital_keyhole",
  "interhemispheric",
  "suboccipital",
]);

export const PlanScenarioRequestSchema = z.object({
  pathologyId: PathologyIdSchema,
  progression: z.number().finite().min(0).max(1),
  chronicityMonths: z.number().finite().min(1).max(60).default(24),
  edemaFactor: z.number().finite().min(0).max(1).default(0.45),
  meanArterialPressureMmHg: z.number().finite().min(65).max(120).default(90),
  approachId: SurgicalApproachIdSchema,
  phaseIndex: z.number().int().min(0).max(5).default(3),
  intraOpCsfDrainageMl: z.number().finite().min(0).max(45).default(22),
  retractionIntensity: z.number().finite().min(0).max(1).default(0.35),
  interventionFraction: z.number().finite().min(0).max(1).default(0.95),
  headElevationDeg: z.number().finite().min(0).max(75).default(20),
  postOpRecoveryDays: z.number().finite().min(1).max(14).default(7),
  headPitchDeg: z.number().finite().min(-45).max(60).default(0),
  headRollDeg: z.number().finite().min(-180).max(180).default(0),
  csfDrainageFraction: z.number().finite().min(0).max(1).default(0.35),
  parenchymaStiffnessKpa: z.number().finite().min(0.5).max(5).default(1.8),
  biomechPhysicsMask: z.number().int().min(0).max(31).default(31),
  userGoal: z.string().trim().max(400).optional(),
  canvasSnapshotBase64: z.string().max(4_000_000).optional(),
});
export type PlanScenarioRequest = z.infer<typeof PlanScenarioRequestSchema>;

export const VerifiedScenarioMetricsSchema = z.object({
  approachId: SurgicalApproachIdSchema,
  approachLabel: z.string(),
  overallSafetyScore: z.number().finite(),
  safetyVerdict: z.enum(["OPTIMAL", "CAUTION", "HIGH_RISK"]),
  peakRetractorPressureMmHg: z.number().finite(),
  peakNavDriftMm: z.number().finite(),
  minCppMmHg: z.number().finite(),
  postOpIcpMmHg: z.number().finite(),
  biomechMidlineShiftMm: z.number().finite(),
  biomechMaxDisplacementMm: z.number().finite(),
});
export type VerifiedScenarioMetrics = z.infer<typeof VerifiedScenarioMetricsSchema>;

export const AppliedPerioperativePlanSchema = z.object({
  recommendedApproachId: SurgicalApproachIdSchema,
  intraOpCsfDrainageMl: z.number().finite().min(0).max(45),
  retractionIntensity: z.number().finite().min(0.05).max(0.95),
  headElevationDeg: z.number().finite().min(0).max(45),
  recommendedHeadPitchDeg: z.number().finite().min(-35).max(45),
  recommendedHeadRollDeg: z.number().finite().min(-90).max(90),
  recommendedPhaseIndex: z.number().int().min(0).max(5),
  enforceFullGhostPhysics: z.boolean(),
});
export type AppliedPerioperativePlan = z.infer<typeof AppliedPerioperativePlanSchema>;

export const PlanScenarioResponseSchema = z.object({
  plan: AppliedPerioperativePlanSchema,
  visualSceneAudit: z.string().min(1),
  ghostPhysicsAnalysis: z.string().min(1),
  approachRationale: z.string().min(1),
  riskMitigations: z.array(z.string().min(1)).min(1).max(5),
  baselineMetrics: VerifiedScenarioMetricsSchema,
  plannedMetrics: VerifiedScenarioMetricsSchema,
  deltas: z.object({
    safetyScoreDelta: z.number().finite(),
    retractorPressureDeltaMmHg: z.number().finite(),
    navDriftDeltaMm: z.number().finite(),
    minCppDeltaMmHg: z.number().finite(),
    biomechShiftDeltaMm: z.number().finite(),
  }),
  toolTrace: z.object({
    toolName: z.string(),
    hadVisualSnapshot: z.boolean(),
    physicsVerified: z.boolean(),
    approachChanged: z.boolean(),
    ghostPhysicsRestored: z.boolean(),
  }),
  model: z.string().min(1),
});
export type PlanScenarioResponse = z.infer<typeof PlanScenarioResponseSchema>;

export const APPLY_PERIOPERATIVE_PLAN_TOOL_NAME = "apply_perioperative_plan";

export const APPLY_PERIOPERATIVE_PLAN_DECLARATION: FunctionDeclaration = {
  name: APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
  description:
    "Propose a geometry- and physics-aware synthetic craniotomy approach, head orientation, CSF drainage volume, retractor intensity, and Ghost Physics enforcement for the active MNI152 pathology scenario. Every numeric parameter is verified immediately by the deterministic Monro-Kellie + 6-phase perioperative solver.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      recommendedApproachId: {
        type: Type.STRING,
        enum: [
          "pterional",
          "supraorbital_keyhole",
          "interhemispheric",
          "suboccipital",
        ],
        description:
          "Best synthetic craniotomy corridor for the active pathology (pterional for ACoA/Moyamoya/Sylvian, supraorbital_keyhole for tuberculum meningioma, interhemispheric for intraventricular tumor, suboccipital for posterior fossa).",
      },
      intraOpCsfDrainageMl: {
        type: Type.NUMBER,
        description:
          "Controlled cisternal CSF drainage volume in mL (0 to 45). Higher drainage widens the corridor and lowers retractor pressure, but excessive drainage increases navigation shift.",
      },
      retractionIntensity: {
        type: Type.NUMBER,
        description:
          "Microsurgical corridor retraction intensity in [0.10, 0.90]. Keep low (0.18-0.35) to keep peak retractor pressure below ischemic thresholds.",
      },
      headElevationDeg: {
        type: Type.NUMBER,
        description:
          "Surgical head elevation angle in degrees [0, 45] (15-30 deg aids venous outflow and lowers ICP without excessive pneumocephalus).",
      },
      recommendedHeadPitchDeg: {
        type: Type.NUMBER,
        description: "Recommended head pitch angle in degrees [-30, 45].",
      },
      recommendedHeadRollDeg: {
        type: Type.NUMBER,
        description: "Recommended head roll angle in degrees [-90, 90].",
      },
      recommendedPhaseIndex: {
        type: Type.INTEGER,
        description:
          "Best perioperative phase index (0..5) to inspect in 3D after applying the plan (typically 4 for Lesion Intervention or 3 for CSF & Retraction).",
      },
      enforceFullGhostPhysics: {
        type: Type.BOOLEAN,
        description:
          "Set true to enforce full rigid cranium + falx + tentorium Monro-Kellie Ghost Physics boundary constraints (always recommended when skull/dura physics were ablated).",
      },
      visualSceneAudit: {
        type: Type.STRING,
        description:
          "2-3 concise engineering sentences describing what you visually observed in the 3D WebGL viewport snapshot (cortical vessels, ventricles, pathology location, bone flap/corridor alignment).",
      },
      ghostPhysicsAnalysis: {
        type: Type.STRING,
        description:
          "1-2 concise technical sentences evaluating rigid cranial/dural Ghost Physics confinement and Monro-Kellie brain shift risk.",
      },
      approachRationale: {
        type: Type.STRING,
        description:
          "1-2 concise technical sentences explaining why the chosen craniotomy approach and CSF/retraction balance improve mechanical safety on this synthetic phantom.",
      },
      riskMitigations: {
        type: Type.ARRAY,
        description: "3 concise engineering action bullets for corridor and ICP/CPP robustness.",
        items: { type: Type.STRING },
      },
    },
    required: [
      "recommendedApproachId",
      "intraOpCsfDrainageMl",
      "retractionIntensity",
      "headElevationDeg",
      "recommendedHeadPitchDeg",
      "recommendedHeadRollDeg",
      "recommendedPhaseIndex",
      "enforceFullGhostPhysics",
      "visualSceneAudit",
      "ghostPhysicsAnalysis",
      "approachRationale",
      "riskMitigations",
    ],
  },
};

export interface ExtractedPerioperativePlan {
  plan: AppliedPerioperativePlan;
  visualSceneAudit: string;
  ghostPhysicsAnalysis: string;
  approachRationale: string;
  riskMitigations: string[];
}

export function extractPerioperativePlanFromResponse(
  response: {
    functionCalls?: Array<{ name?: string; args?: Record<string, unknown> }>;
    candidates?: Array<{
      content?: {
        parts?: Array<{
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  },
  fallbackApproachId: z.infer<typeof SurgicalApproachIdSchema>,
): ExtractedPerioperativePlan {
  let matchingCall = response.functionCalls?.find(
    (fc) => fc.name === APPLY_PERIOPERATIVE_PLAN_TOOL_NAME,
  );
  if (!matchingCall && response.candidates) {
    for (const candidate of response.candidates) {
      const parts = candidate.content?.parts ?? [];
      for (const part of parts) {
        if (part.functionCall?.name === APPLY_PERIOPERATIVE_PLAN_TOOL_NAME) {
          matchingCall = part.functionCall;
          break;
        }
      }
      if (matchingCall) break;
    }
  }

  if (!matchingCall || !matchingCall.args) {
    throw new Error(
      `Gemini did not invoke the required function '${APPLY_PERIOPERATIVE_PLAN_TOOL_NAME}'.`,
    );
  }

  const args = matchingCall.args;
  const rawApproach = String(args.recommendedApproachId ?? "");
  const approachParsed = SurgicalApproachIdSchema.safeParse(rawApproach);
  const recommendedApproachId = approachParsed.success
    ? approachParsed.data
    : fallbackApproachId;

  const plan: AppliedPerioperativePlan = AppliedPerioperativePlanSchema.parse({
    recommendedApproachId,
    intraOpCsfDrainageMl: roundTo(
      clampNumber(Number(args.intraOpCsfDrainageMl ?? 22), 0, 45),
      1,
    ),
    retractionIntensity: roundTo(
      clampNumber(Number(args.retractionIntensity ?? 0.28), 0.05, 0.95),
      2,
    ),
    headElevationDeg: roundTo(
      clampNumber(Number(args.headElevationDeg ?? 25), 0, 45),
      0,
    ),
    recommendedHeadPitchDeg: roundTo(
      clampNumber(Number(args.recommendedHeadPitchDeg ?? 15), -35, 45),
      0,
    ),
    recommendedHeadRollDeg: roundTo(
      clampNumber(Number(args.recommendedHeadRollDeg ?? 0), -90, 90),
      0,
    ),
    recommendedPhaseIndex: Math.round(
      clampNumber(Number(args.recommendedPhaseIndex ?? 4), 0, 5),
    ),
    enforceFullGhostPhysics:
      typeof args.enforceFullGhostPhysics === "boolean"
        ? args.enforceFullGhostPhysics
        : true,
  });

  const visualSceneAudit =
    typeof args.visualSceneAudit === "string" && args.visualSceneAudit.trim().length > 0
      ? args.visualSceneAudit.trim()
      : "Evaluated 3D synthetic MNI152 phantom geometry, vascular proximity, and cranial approach corridor alignment.";

  const ghostPhysicsAnalysis =
    typeof args.ghostPhysicsAnalysis === "string" &&
    args.ghostPhysicsAnalysis.trim().length > 0
      ? args.ghostPhysicsAnalysis.trim()
      : "Full rigid cranial and dural Ghost Physics constraints preserve realistic Monro-Kellie shift limits during surgical corridor planning.";

  const approachRationale =
    typeof args.approachRationale === "string" &&
    args.approachRationale.trim().length > 0
      ? args.approachRationale.trim()
      : "Selected approach balances shallow corridor working depth, low cortical retractor pressure, and controlled CSF relaxation.";

  const rawMitigations = Array.isArray(args.riskMitigations)
    ? args.riskMitigations
        .map((m) => (typeof m === "string" ? m.trim() : ""))
        .filter((m) => m.length > 0)
        .slice(0, 5)
    : [];

  const riskMitigations =
    rawMitigations.length > 0
      ? rawMitigations
      : [
          "Keep Ghost Physics rigid skull and falx/tentorium constraints enabled while visually stripping outer layers.",
          "Limit cisternal CSF drainage to prevent excessive navigation shift while keeping retractor pressure below ischemic thresholds.",
          "Maintain 20–30 deg head elevation to support venous outflow and stable post-op intracranial pressure.",
        ];

  return {
    plan,
    visualSceneAudit,
    ghostPhysicsAnalysis,
    approachRationale,
    riskMitigations,
  };
}
