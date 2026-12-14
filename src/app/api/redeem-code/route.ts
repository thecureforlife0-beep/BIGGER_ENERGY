import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { redeemAccessCode } from '@/lib/access-codes/store';
import { isRateLimited, rateLimitResponse, recordRateLimitHit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const REDEEM_RL = {
  namespace: 'redeem-code-v2',
  maxRequests: 15,
  windowSeconds: 120,
};

const BodySchema = z.object({
  code: z.string().trim().min(4, 'Enter your full access code.').max(128),
  email: z.string().trim().email().optional().or(z.literal('')),
});

export async function POST(req: NextRequest) {
  try {
    if (await isRateLimited(req, REDEEM_RL)) {
      return rateLimitResponse(REDEEM_RL.windowSeconds);
    }

    const body = await req.json().catch(() => null);
    const parsed = BodySchema.safeParse(body);

    if (!parsed.success) {
      await recordRateLimitHit(req, REDEEM_RL);
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues[0]?.message || 'Please enter a valid access code.',
        },
        { status: 400 },
      );
    }

    const result = await redeemAccessCode(
      parsed.data.code,
      parsed.data.email || undefined,
    );

    if (!result.ok || !result.token || !result.courseId) {
      await recordRateLimitHit(req, REDEEM_RL);
      return NextResponse.json(
        { ok: false, error: result.error ?? 'Could not redeem access code.' },
        { status: result.status || 400 },
      );
    }

    const redirectUrl = `/my-course/${encodeURIComponent(result.courseId)}`;
    const response = NextResponse.json({
      ok: true,
      courseId: result.courseId,
      redirectUrl,
    });

    response.cookies.set('eggplant_access', result.token, {
      httpOnly: true,
      secure: req.nextUrl.protocol === 'https:',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    return response;
  } catch (err) {
    console.error('[redeem-code] unexpected failure:', err);
    return NextResponse.json(
      { ok: false, error: 'Code verification is temporarily unavailable. Please retry.' },
      { status: 503 },
    );
  }
}
