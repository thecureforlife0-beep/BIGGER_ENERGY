import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { redis } from '@/lib/redis';

interface RateLimitOptions {
  namespace: string;
  maxRequests: number;
  windowSeconds: number;
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

function getBucketKey(req: NextRequest, namespace: string, windowSeconds: number): string {
  const ip = getClientIp(req);
  const ipHash = createHash('sha256').update(ip, 'utf8').digest('hex').slice(0, 24);
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  return `rl:${namespace}:${ipHash}:${bucket}`;
}

export function rateLimitResponse(windowSeconds: number): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: `Too many attempts. Please wait ${Math.ceil(windowSeconds / 60)} minute(s) and try again.`,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(windowSeconds),
        'Cache-Control': 'no-store',
      },
    },
  );
}

/**
 * Checks whether the caller has exceeded `maxRequests` without incrementing.
 * Pair with `recordRateLimitHit` to count only failed attempts (e.g. wrong access codes).
 */
export async function isRateLimited(
  req: NextRequest,
  { namespace, maxRequests, windowSeconds }: RateLimitOptions,
): Promise<boolean> {
  try {
    const key = getBucketKey(req, namespace, windowSeconds);
    const current = await redis.get<number | string>(key);
    return Number(current || 0) >= maxRequests;
  } catch (err) {
    console.warn('[rate-limit] check skipped due to storage error:', err);
    return false;
  }
}

export async function recordRateLimitHit(
  req: NextRequest,
  { namespace, windowSeconds }: Pick<RateLimitOptions, 'namespace' | 'windowSeconds'>,
): Promise<void> {
  try {
    const key = getBucketKey(req, namespace, windowSeconds);
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSeconds);
    }
  } catch (err) {
    console.warn('[rate-limit] hit recording skipped due to storage error:', err);
  }
}

/**
 * Redis-backed fixed-window rate limiter keyed by hashed client IP + namespace.
 * Returns null if allowed, or a 429 NextResponse if limit is exceeded.
 */
export async function enforceRateLimit(
  req: NextRequest,
  { namespace, maxRequests, windowSeconds }: RateLimitOptions,
): Promise<NextResponse | null> {
  try {
    const key = getBucketKey(req, namespace, windowSeconds);
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSeconds);
    }
    if (count > maxRequests) {
      return rateLimitResponse(windowSeconds);
    }
  } catch (err) {
    console.warn('[rate-limit] skipped due to storage error:', err);
  }

  return null;
}
