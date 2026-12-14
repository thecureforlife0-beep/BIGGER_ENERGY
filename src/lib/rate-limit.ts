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

/**
 * Redis-backed fixed-window rate limiter keyed by hashed client IP + namespace.
 * Returns null if allowed, or a 429 NextResponse if limit is exceeded.
 */
export async function enforceRateLimit(
  req: NextRequest,
  { namespace, maxRequests, windowSeconds }: RateLimitOptions,
): Promise<NextResponse | null> {
  try {
    const ip = getClientIp(req);
    const ipHash = createHash('sha256').update(ip, 'utf8').digest('hex').slice(0, 24);
    const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
    const key = `rl:${namespace}:${ipHash}:${bucket}`;

    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, windowSeconds);
    }

    if (count > maxRequests) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Too many attempts. Please wait a few minutes and try again.',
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
  } catch (err) {
    // Fail open on rate-limiter storage error only after logging, never crashing legit checkout
    console.warn('[rate-limit] skipped due to storage error:', err);
  }

  return null;
}
