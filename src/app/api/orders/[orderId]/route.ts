import { NextRequest, NextResponse } from 'next/server';
import { getOrder } from '@/lib/orders/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ORDER_ID_RE = /^ord(?:_hosted)?_[a-zA-Z0-9_-]{8,64}$/;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await params;
  if (!ORDER_ID_RE.test(orderId)) {
    return NextResponse.json({ error: 'invalid_order_id' }, { status: 400 });
  }
  const order = await getOrder(orderId);
  if (!order) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // Minimal projection — never leak wallets, tx hash, or internal metadata
  return NextResponse.json(
    {
      orderId: order.id,
      status: order.status,
      fulfilled: order.status === 'fulfilled',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
