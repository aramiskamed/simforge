import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import {
  COMPLIANCE_DISCLAIMER,
  getPhantomById,
  sphericalToEntryPoint,
  type PhantomId,
} from "@simforge/sim-core-ts";
import type { z } from "zod";

/**
 * Mandatory Hackathon Compliance System Instruction prepended to EVERY Gemini call.
 * Guarantees strict pre-clinical synthetic geometry framing with zero medical advice.
 */
export const COMPLIANCE_SYSTEM_INSTRUCTION = [
  "You are the SimForge: Neuro-Corridor Robotics Geometry Assistant.",
  "STRICT COMPLIANCE RULES (NON-NEGOTIABLE):",
  "1. Operate EXCLUSIVELY on pre-clinical synthetic parametric anatomical phantoms (MNI-inspired research atlas geometry in millimeters).",
  "2. Provide ZERO medical advice, ZERO clinical diagnosis, ZERO patient-specific guidance, and ZERO surgical or clinical treatment recommendations.",
  "3. Treat all structures (vessels, tracts, ventricles, skull boundaries) purely as analytical Signed Distance Field (SDF) geometric primitives (spheres and capsules) in a robotics trajectory simulation sandbox.",
  "4. Express all reasoning strictly in mathematical, spatial, and robotics engineering terms (millimeters, spherical coordinates thetaDeg/phiDeg, Monte Carlo collision probability, perturbation vectors).",
  "5. Respond strictly in concise, technical English.",
  `6. Mandatory context banner: "${COMPLIANCE_DISCLAIMER}"`,
].join("\n");

export function buildSystemInstruction(roleSupplement: string): string {
  return `${COMPLIANCE_SYSTEM_INSTRUCTION}\n\nTASK ROLE:\n${roleSupplement.trim()}`;
}

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";

export function getGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_GEMINI_MODEL;
}

// ---------------------------------------------------------------------------
// Structured Error Handling
// ---------------------------------------------------------------------------

export type GeminiErrorCode =
  | "INVALID_REQUEST"
  | "RATE_LIMITED"
  | "MISSING_API_KEY"
  | "INVALID_MODEL_OUTPUT"
  | "UPSTREAM_ERROR";

export class GeminiRouteError extends Error {
  public readonly status: number;
  public readonly code: GeminiErrorCode;
  public readonly details?: unknown;
  public readonly headers?: Record<string, string>;

  constructor(params: {
    status: number;
    code: GeminiErrorCode;
    message: string;
    details?: unknown;
    headers?: Record<string, string>;
  }) {
    super(params.message);
    this.name = "GeminiRouteError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.headers = params.headers;
  }
}

export function handleGeminiRouteError(err: unknown): NextResponse {
  if (err instanceof GeminiRouteError) {
    const body: Record<string, unknown> = {
      error: err.message,
      code: err.code,
    };
    if (err.details !== undefined) {
      body.details = err.details;
    }
    return NextResponse.json(body, {
      status: err.status,
      headers: err.headers,
    });
  }

  // Handle upstream @google/genai HTTP status errors cleanly without leaking credentials
  const statusFromErr =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (statusFromErr === 429) {
    return NextResponse.json(
      {
        error: "Upstream Gemini API rate limit or quota exceeded. Please retry shortly.",
        code: "RATE_LIMITED",
      },
      { status: 429 },
    );
  }

  if (statusFromErr === 401 || statusFromErr === 403) {
    return NextResponse.json(
      {
        error:
          "Gemini API authentication failed. Verify GEMINI_API_KEY or the X-Gemini-Api-Key header.",
        code: "MISSING_API_KEY",
      },
      { status: 503 },
    );
  }

  return NextResponse.json(
    {
      error:
        "Unexpected error while communicating with the Gemini runtime. Please retry.",
      code: "UPSTREAM_ERROR",
    },
    { status: 502 },
  );
}

// ---------------------------------------------------------------------------
// API Key Resolution (never logged or echoed)
// ---------------------------------------------------------------------------

function extractValidHeaderApiKey(request?: Request | Headers): string | null {
  const headers =
    request instanceof Headers
      ? request
      : request && "headers" in request
        ? request.headers
        : undefined;

  const headerKey = headers?.get("x-gemini-api-key")?.trim();
  if (
    headerKey &&
    headerKey.length >= 8 &&
    headerKey.length <= 256 &&
    /^[\x21-\x7E]+$/.test(headerKey)
  ) {
    return headerKey;
  }
  return null;
}

/**
 * Resolve Gemini API key from server environment `GEMINI_API_KEY` first,
 * falling back to per-request header `X-Gemini-Api-Key` when non-empty and valid.
 * If the hosted quota has been exhausted and a valid client header key is provided,
 * the client's session-only key is used directly.
 * Never logs or includes the key in any error payload.
 */
export function resolveGeminiApiKey(request?: Request | Headers): string {
  const headerKey = extractValidHeaderApiKey(request);
  const envKey = process.env.GEMINI_API_KEY?.trim();

  if (envKey && envKey.length > 0) {
    if (headerKey && geminiHostedQuotaLimiter.isExhausted(HOSTED_QUOTA_KEY)) {
      return headerKey;
    }
    return envKey;
  }

  if (headerKey) {
    return headerKey;
  }

  throw new GeminiRouteError({
    status: 503,
    code: "MISSING_API_KEY",
    message:
      "Gemini API key is not configured. Set GEMINI_API_KEY in the server environment or supply a valid key via the X-Gemini-Api-Key request header.",
  });
}

// ---------------------------------------------------------------------------
// Client Creation & Dependency Injection for Unit Tests
// ---------------------------------------------------------------------------

export type GeminiClientFactory = (apiKey: string) => GoogleGenAI;

let activeClientFactory: GeminiClientFactory = (apiKey: string) =>
  new GoogleGenAI({ apiKey });

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return activeClientFactory(apiKey);
}

/**
 * Test-only hook to inject a mocked `@google/genai` client without hitting live APIs.
 */
export function __setGeminiClientFactoryForTests(
  factory: GeminiClientFactory | null,
): void {
  activeClientFactory =
    factory ?? ((apiKey: string) => new GoogleGenAI({ apiKey }));
}

// ---------------------------------------------------------------------------
// In-Memory Sliding-Window IP Rate Limiter
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxTrackedKeys: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options?: {
    maxRequests?: number;
    windowMs?: number;
    maxTrackedKeys?: number;
  }) {
    this.maxRequests = options?.maxRequests ?? 30;
    this.windowMs = options?.windowMs ?? 10 * 60 * 1000; // 10 minutes
    this.maxTrackedKeys = options?.maxTrackedKeys ?? 5000;
  }

  public check(ip: string, nowMs = Date.now()): RateLimitResult {
    const key = ip || "local";
    const windowStart = nowMs - this.windowMs;

    let timestamps = this.buckets.get(key);
    if (timestamps) {
      timestamps = timestamps.filter((ts) => ts > windowStart);
    } else {
      timestamps = [];
    }

    if (timestamps.length >= this.maxRequests) {
      this.buckets.set(key, timestamps);
      const oldestInWindow = timestamps[0] ?? nowMs;
      const resetAtMs = oldestInWindow + this.windowMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((resetAtMs - nowMs) / 1000),
      );
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    // Prevent unbounded memory growth under arbitrary IP headers
    if (!this.buckets.has(key) && this.buckets.size >= this.maxTrackedKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }

    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);

    const oldestInWindow = timestamps[0] ?? nowMs;
    const resetAtMs = oldestInWindow + this.windowMs;

    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  public isExhausted(key: string, nowMs = Date.now()): boolean {
    const windowStart = nowMs - this.windowMs;
    const timestamps = this.buckets.get(key);
    if (!timestamps) return false;
    const activeCount = timestamps.filter((ts) => ts > windowStart).length;
    return activeCount >= this.maxRequests;
  }

  public getLimit(): number {
    return this.maxRequests;
  }

  public peekRemaining(key: string, nowMs = Date.now()): number {
    const windowStart = nowMs - this.windowMs;
    const timestamps = this.buckets.get(key);
    if (!timestamps) return this.maxRequests;
    const activeCount = timestamps.filter((ts) => ts > windowStart).length;
    return Math.max(0, this.maxRequests - activeCount);
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export const HOSTED_QUOTA_KEY = "__hosted_global__";
export const DEFAULT_HOSTED_MAX_CALLS = 500;

function parseHostedMaxCalls(): number {
  const raw = Number(process.env.GEMINI_HOSTED_MAX_CALLS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 10000) {
    return Math.floor(raw);
  }
  return DEFAULT_HOSTED_MAX_CALLS;
}

export const geminiRateLimiter = new SlidingWindowRateLimiter({
  maxRequests: process.env.VERCEL === "1" ? 15 : 30,
  windowMs: 10 * 60 * 1000,
});

/**
 * Global cap on total hosted Gemini API calls per 24h window (~85-100 full judge evaluations).
 * Configurable via GEMINI_HOSTED_MAX_CALLS (default: 500). Visitors supplying their own
 * session-only X-Gemini-Api-Key bypass this hosted quota cap cleanly.
 */
export const geminiHostedQuotaLimiter = new SlidingWindowRateLimiter({
  maxRequests: parseHostedMaxCalls(),
  windowMs: 24 * 60 * 60 * 1000,
  maxTrackedKeys: 4,
});

function assertAllowedBrowserOrigin(request: Request): void {
  if (process.env.VERCEL !== "1") return;
  // Allow session-only BYOK requests without origin restriction
  if (request.headers.get("x-gemini-api-key")?.trim()) return;
  const origin = request.headers.get("origin")?.trim();
  if (!origin) return;
  const host = request.headers.get("host")?.trim();
  try {
    const parsedOrigin = new URL(origin);
    const sameHost = host && parsedOrigin.host.toLowerCase() === host.toLowerCase();
    const isVercelSimforge =
      parsedOrigin.hostname.endsWith(".vercel.app") &&
      parsedOrigin.hostname.startsWith("simforge");
    const isLocal =
      parsedOrigin.hostname === "localhost" || parsedOrigin.hostname === "127.0.0.1";
    if (!sameHost && !isVercelSimforge && !isLocal) {
      throw new GeminiRouteError({
        status: 403,
        code: "INVALID_REQUEST",
        message:
          "Cross-origin requests to the hosted Gemini proxy are not permitted. Launch the sandbox directly or supply your own X-Gemini-Api-Key header.",
      });
    }
  } catch (err) {
    if (err instanceof GeminiRouteError) throw err;
  }
}

export function extractClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "local";
}

export function enforceRateLimit(
  request: Request,
  limiter: SlidingWindowRateLimiter = geminiRateLimiter,
  hostedQuotaLimiter: SlidingWindowRateLimiter = geminiHostedQuotaLimiter,
): RateLimitResult {
  assertAllowedBrowserOrigin(request);
  const ip = extractClientIp(request);
  const verdict = limiter.check(ip);
  if (!verdict.allowed) {
    throw new GeminiRouteError({
      status: 429,
      code: "RATE_LIMITED",
      message: `Rate limit exceeded (${verdict.limit} requests per 10 minutes). Retry in ${verdict.retryAfterSeconds}s.`,
      details: { retryAfterSeconds: verdict.retryAfterSeconds },
      headers: {
        "Retry-After": String(verdict.retryAfterSeconds),
        "X-RateLimit-Limit": String(verdict.limit),
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": String(Math.ceil(verdict.resetAtMs / 1000)),
      },
    });
  }

  // Enforce global hosted call cap only when serving via server GEMINI_API_KEY
  // (never blocks visitors who supply their own session-only X-Gemini-Api-Key).
  const usingClientKey = extractValidHeaderApiKey(request) !== null;
  const hasServerKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  if (hasServerKey && !usingClientKey) {
    const hostedVerdict = hostedQuotaLimiter.check(HOSTED_QUOTA_KEY);
    if (!hostedVerdict.allowed) {
      throw new GeminiRouteError({
        status: 429,
        code: "RATE_LIMITED",
        message: `Hosted hackathon demo quota reached (${hostedVerdict.limit}/${hostedVerdict.limit} calls in 24h). To keep testing immediately, paste your own Gemini API key in the "Optional Gemini API Key" field (session memory only).`,
        details: {
          hostedQuotaLimit: hostedVerdict.limit,
          retryAfterSeconds: hostedVerdict.retryAfterSeconds,
        },
        headers: {
          "Retry-After": String(hostedVerdict.retryAfterSeconds),
          "X-Hosted-Quota-Limit": String(hostedVerdict.limit),
          "X-Hosted-Quota-Remaining": "0",
        },
      });
    }
  }

  return verdict;
}

export function rateLimitHeaders(verdict: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(verdict.limit),
    "X-RateLimit-Remaining": String(verdict.remaining),
    "X-RateLimit-Reset": String(Math.ceil(verdict.resetAtMs / 1000)),
    "X-Hosted-Quota-Limit": String(geminiHostedQuotaLimiter.getLimit()),
    "X-Hosted-Quota-Remaining": String(
      geminiHostedQuotaLimiter.peekRemaining(HOSTED_QUOTA_KEY),
    ),
  };
}

// ---------------------------------------------------------------------------
// Request Body & Deterministic Safety Parsers
// ---------------------------------------------------------------------------

export async function parseAndValidateRequest<T>(
  request: Request,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    throw new GeminiRouteError({
      status: 400,
      code: "INVALID_REQUEST",
      message: "Request body must be valid JSON.",
    });
  }

  const result = schema.safeParse(rawBody);
  if (!result.success) {
    throw new GeminiRouteError({
      status: 400,
      code: "INVALID_REQUEST",
      message: "Request payload failed schema validation.",
      details: result.error.flatten(),
    });
  }

  return result.data;
}

/**
 * Deterministic JSON extractor and Zod validator for structured Gemini responses.
 * Safely strips optional markdown fences and validates against strict Zod schemas.
 */
export function parseModelJsonSafely<T>(
  rawText: string | undefined,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): T {
  if (!rawText || rawText.trim().length === 0) {
    throw new GeminiRouteError({
      status: 502,
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini returned an empty response payload.",
    });
  }

  let cleaned = rawText.trim();
  const fencedMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch?.[1]) {
    cleaned = fencedMatch[1].trim();
  }

  // If leading/trailing commentary surrounds a JSON object, isolate the outer braces
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    throw new GeminiRouteError({
      status: 502,
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini output could not be parsed as valid JSON.",
    });
  }

  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    throw new GeminiRouteError({
      status: 502,
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini JSON output failed strict schema validation.",
      details: validated.error.flatten(),
    });
  }

  return validated.data;
}

/**
 * Sanitize an optional base64 canvas snapshot (supporting raw base64 or data URLs).
 * Returns null if absent; throws 400 if malformed.
 */
export function parseCanvasSnapshotBase64(
  input: string | undefined,
): { mimeType: "image/png" | "image/jpeg" | "image/webp"; data: string } | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  let mimeType: "image/png" | "image/jpeg" | "image/webp" = "image/png";
  let payload = trimmed;

  const dataUrlMatch = trimmed.match(
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i,
  );
  if (dataUrlMatch) {
    const matchedMime = dataUrlMatch[1]?.toLowerCase();
    if (
      matchedMime === "image/png" ||
      matchedMime === "image/jpeg" ||
      matchedMime === "image/webp"
    ) {
      mimeType = matchedMime;
    }
    payload = (dataUrlMatch[2] ?? "").replace(/\s+/g, "");
  } else {
    payload = trimmed.replace(/\s+/g, "");
  }

  if (payload.length < 16 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    throw new GeminiRouteError({
      status: 400,
      code: "INVALID_REQUEST",
      message:
        "canvasSnapshotBase64 must be a valid base64-encoded PNG, JPEG, or WebP image.",
    });
  }

  return { mimeType, data: payload };
}

// ---------------------------------------------------------------------------
// Synthetic Phantom Geometry Digest for Spatial Reasoning
// ---------------------------------------------------------------------------

export function buildPhantomGeometryDigest(phantomId: PhantomId): string {
  const phantom = getPhantomById(phantomId);
  const { skullBoundary, target, structures } = phantom;
  const fmt = (v: readonly [number, number, number]) =>
    `[${v[0].toFixed(1)}, ${v[1].toFixed(1)}, ${v[2].toFixed(1)}]`;

  const structureLines = structures.map((s) => {
    if (s.shape === "sphere") {
      return `  - ${s.id} (${s.category}, "${s.name}"): sphere center=${fmt(s.center)} mm, radius=${s.radiusMm.toFixed(1)} mm`;
    }
    return `  - ${s.id} (${s.category}, "${s.name}"): capsule a=${fmt(s.a)} -> b=${fmt(s.b)} mm, radius=${s.radiusMm.toFixed(1)} mm`;
  });

  const naivePt = sphericalToEntryPoint(
    phantom.naiveEntrySpherical.thetaDeg,
    phantom.naiveEntrySpherical.phiDeg,
    skullBoundary.radiusMm,
    skullBoundary.center,
  );

  return [
    `Synthetic Phantom: ${phantom.id} — "${phantom.name}" (${phantom.atlasLabel})`,
    `Skull Hemisphere: center=${fmt(skullBoundary.center)} mm, radius=${skullBoundary.radiusMm} mm`,
    `Spherical Entry Convention: x = R*sin(theta)*cos(phi), y = R*cos(theta), z = R*sin(theta)*sin(phi)`,
    `  - thetaDeg in [5, 82]: 5 deg = near superior +Y vertex (steep vertical); 82 deg = low lateral rim`,
    `  - phiDeg in [-180, 180]: 0 = +X right, +90 = +Z anterior, -90 = -Z posterior, +-180 = -X left`,
    `Deep Target Sphere: ${target.name} at ${fmt(target.center)} mm (radius=${target.radiusMm.toFixed(1)} mm)`,
    `Naive Baseline Entry: theta=${phantom.naiveEntrySpherical.thetaDeg} deg, phi=${phantom.naiveEntrySpherical.phiDeg} deg -> 3D ${fmt(naivePt)} mm`,
    `Avoidance SDF Structures (${structures.length}):`,
    ...structureLines,
  ].join("\n");
}
