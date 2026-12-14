import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { PRODUCT, BLUNT } from '@/lib/blunt/config';
import { createOrder, findOpenOrderBySession } from '@/lib/orders/store';
import { enforceRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  sessionId: z.string().min(8).max(64).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const rateLimited = await enforceRateLimit(req, {
      namespace: 'create-order',
      maxRequests: 20,
      windowSeconds: 600,
    });
    if (rateLimited) return rateLimited;

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
    }

    const sessionId = parsed.data.sessionId ?? randomUUID();

    // Resume rather than duplicate on double-tap / sheet re-open
    const resumed = await findOpenOrderBySession(sessionId);
    const order = resumed ?? (await createOrder(sessionId, PRODUCT.priceUsd));

    return NextResponse.json({
      orderId: order.id,
      sessionId,
      amountUsd: order.amountUsd, // server-derived, never client-sent
      courseId: order.courseId,
      publicKey: BLUNT.publicKey,
      chains: BLUNT.acceptedChains,
      mode: BLUNT.mode,
      resumed: Boolean(resumed),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown server error';
    console.error('[blunt/create-order] failed:', message);
    return NextResponse.json(
      {
        error: 'order_creation_failed',
        detail: message.includes('Redis')
          ? 'Storage backend (Upstash Redis) is not configured on this deployment.'
          : 'Unable to create order.',
      },
      { status: 503 },
    );
  }
}
