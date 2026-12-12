import { openui, userId } from "@/lib/openui";
import { NextResponse } from "next/server";

/**
 * Mints the short-lived fct_ token the browser uses for the storage plane.
 * The token binds its scope: storage calls are locked to its user_id/app_id.
 * For multi-user apps, derive user_id from your server-side auth session
 * here — never from the request body.
 *
 * The minted token is cached in memory until shortly before it expires, and
 * a mint that times out or fails at the network layer is retried a few times
 * with a bounded per-attempt deadline: a single hung mint must not leave the
 * UI waiting on the transport's multi-minute default timeout. Auth/limit
 * refusals (4xx) are surfaced immediately — retrying cannot fix them.
 */

interface CachedToken {
  token: string;
  expires_at: number; // unix seconds
}

const cache = new Map<string, CachedToken>();
let inflight: Promise<CachedToken> | null = null;

const MINT_ATTEMPTS = 4;
const MINT_TIMEOUT_MS = 75_000;
const EXPIRY_MARGIN_S = 60;

function isRetryable(error: unknown): boolean {
  const status = (error as { status?: number }).status;
  if (status !== undefined) return status >= 500;
  const name = (error as { name?: string }).name;
  // AbortSignal.timeout fires TimeoutError; a dropped connection surfaces
  // as a TypeError from fetch. Both are worth another attempt. A missing
  // THESYS_API_KEY also has no status but is a plain Error — not retryable,
  // and the caller rethrows it so the misconfiguration stays loud.
  return name === "TimeoutError" || name === "AbortError" || error instanceof TypeError;
}

async function mintWithRetry(): Promise<CachedToken> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MINT_ATTEMPTS; attempt++) {
    try {
      return await openui.createFrontendToken(
        { userId },
        { signal: AbortSignal.timeout(MINT_TIMEOUT_MS) },
      );
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === MINT_ATTEMPTS) throw error;
      console.error(
        `[frontend-token] mint attempt ${attempt} failed, retrying:`,
        (error as Error).message,
      );
      await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
    }
  }
  throw lastError;
}

export async function POST() {
  const nowS = Math.floor(Date.now() / 1000);
  const cached = cache.get(userId);
  if (cached && cached.expires_at - EXPIRY_MARGIN_S > nowS) {
    return NextResponse.json(cached);
  }
  try {
    // Concurrent page loads share one mint instead of stampeding the API.
    inflight ??= mintWithRetry().finally(() => {
      inflight = null;
    });
    const minted = await inflight;
    cache.set(userId, minted);
    return NextResponse.json(minted);
  } catch (error) {
    // A missing THESYS_API_KEY has no status and is not retryable. Answer
    // with JSON naming the problem instead of throwing it into an empty
    // 500 page — the message is the actionable part for logs and callers.
    const status = (error as { status?: number }).status;
    if (status === undefined && !isRetryable(error)) {
      console.error("[frontend-token] mint misconfigured:", (error as Error).message);
      return NextResponse.json(
        { error: { message: (error as Error).message } },
        { status: 500 },
      );
    }
    console.error("[frontend-token] mint failed:", status, (error as Error).message);
    return NextResponse.json(
      { error: { message: (error as Error).message } },
      { status: status ?? 502 },
    );
  }
}
