import { NextRequest, NextResponse } from 'next/server';
import {
  fetchWhopEmailFallback,
  verifyWhopWebhookSignature,
  type WhopWebhookEvent,
} from '@/lib/whop/client';
import {
  claimPaymentEvent,
  markEventDone,
  getOrCreateOrderByPayment,
  patchOrder,
} from '@/lib/orders/store';
import { issueEntitlement } from '@/lib/entitlements/store';
import { issueWhopAccessCode } from '@/lib/access-codes/store';
import { dispatchEmail, buildAccessEmailHtml, escapeHtml } from '@/lib/email/sendAccessEmail';
import { storefrontContent } from '@/lib/course-content';
import { redis } from '@/lib/redis';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractEmail(data: Record<string, unknown>): string {
  const userObj = data.user as Record<string, unknown> | undefined;
  const memberObj = data.member as Record<string, unknown> | undefined;
  const candidate =
    data.customer_email ??
    userObj?.email ??
    memberObj?.email ??
    data.email ??
    data.receipt_email ??
    '';
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function extractMoney(data: Record<string, unknown>): { amount: number; currency: string } {
  // Whop API 2026-12+ represents total as { amount: "22.30", currency: "usd", ... }
  const totalVal = data.total;
  if (totalVal && typeof totalVal === 'object') {
    const obj = totalVal as Record<string, unknown>;
    const amt = Number(obj.amount ?? obj.value ?? Number.NaN);
    const cur = typeof obj.currency === 'string' ? obj.currency.toLowerCase() : 'usd';
    if (Number.isFinite(amt)) {
      return { amount: amt, currency: cur };
    }
  }

  const rawNum =
    typeof data.total === 'number'
      ? data.total
      : typeof data.final_amount === 'number'
        ? data.final_amount
        : Number(data.total ?? data.final_amount ?? Number.NaN);
  const cur = typeof data.currency === 'string' ? data.currency.toLowerCase() : 'usd';
  if (Number.isFinite(rawNum)) {
    return { amount: rawNum, currency: cur };
  }

  return { amount: storefrontContent.product.priceUsd, currency: cur };
}

export async function POST(req: NextRequest) {
  // 1. Read raw body BEFORE parsing JSON (required for Standard Webhooks HMAC)
  const rawBody = await req.text();
  const secret = process.env.WHOP_WEBHOOK_SECRET?.trim() ?? '';

  // 2. Fail-closed verification
  if (!secret) {
    console.error('[whop/webhook] WHOP_WEBHOOK_SECRET is not configured — rejecting fail-closed.');
    return NextResponse.json({ error: 'webhook_secret_not_configured' }, { status: 503 });
  }

  if (!verifyWhopWebhookSignature(rawBody, req.headers, secret)) {
    console.warn('[whop/webhook] Invalid signature or expired timestamp.');
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  // 3. Parse event JSON
  let event: WhopWebhookEvent;
  try {
    event = JSON.parse(rawBody) as WhopWebhookEvent;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  if (event.type !== 'payment.succeeded' && event.type !== 'membership.activated') {
    return NextResponse.json({ received: true, ignored: event.type }, { status: 200 });
  }

  const data = event.data ?? {};
  const expectedProductId = (process.env.WHOP_PRODUCT_ID ?? 'prod_PCSzTvSf4CUTo').trim();
  const expectedPlanId = (process.env.WHOP_PLAN_ID ?? 'plan_O8ixsO11ab66o').trim();
  const productObj = data.product as Record<string, unknown> | undefined;
  const planObj = data.plan as Record<string, unknown> | undefined;
  const eventProductId = String(data.product_id ?? productObj?.id ?? '').trim();
  const eventPlanId = String(data.plan_id ?? planObj?.id ?? '').trim();

  if (expectedProductId && eventProductId && eventProductId !== expectedProductId) {
    return NextResponse.json({ received: true, ignored: 'different_product' }, { status: 200 });
  }
  if (expectedPlanId && eventPlanId && eventPlanId !== expectedPlanId) {
    return NextResponse.json({ received: true, ignored: 'different_plan' }, { status: 200 });
  }

  const membershipObj = data.membership as Record<string, unknown> | undefined;
  const userObj = data.user as Record<string, unknown> | undefined;
  const membershipId = String(
    membershipObj?.id ??
      data.membership_id ??
      (event.type.startsWith('membership.') ? data.id ?? '' : ''),
  ).trim();
  const paymentId = event.type.startsWith('payment.') ? String(data.id ?? '').trim() : '';
  const userId = typeof userObj?.id === 'string' ? userObj.id.trim() : '';

  const whopRef = membershipId || paymentId || String(data.id ?? event.id).trim();
  const dedupeKey = `whop_${event.id || whopRef}`;

  const first = await claimPaymentEvent(dedupeKey);
  if (!first) {
    return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
  }

  let buyerEmail = extractEmail(data);
  if (!buyerEmail) {
    buyerEmail = await fetchWhopEmailFallback({ paymentId, membershipId, userId });
  }

  const courseId = storefrontContent.course.id;
  const { amount: rawTotal, currency } = extractMoney(data);
  const amountUsd = currency === 'usd' ? rawTotal : storefrontContent.product.priceUsd;

  const order = await getOrCreateOrderByPayment(
    whopRef,
    amountUsd,
    buyerEmail || 'whop-buyer@biggerenergy.local',
    courseId,
  );

  if (rawTotal <= 0 || (currency === 'usd' && rawTotal < storefrontContent.product.priceUsd - 0.05)) {
    await patchOrder(order.id, { status: 'manual_review' });
    await markEventDone(dedupeKey);
    return NextResponse.json(
      { error: 'amount_mismatch', rawTotal, currency },
      { status: 409 },
    );
  }

  await patchOrder(order.id, {
    status: 'paid',
    email: buyerEmail || order.email,
    paymentId: whopRef,
    isTest: false,
    paidAt: new Date().toISOString(),
  });

  const { created, token } = await issueEntitlement({
    orderId: order.id,
    courseId,
    email: buyerEmail || 'whop-buyer@biggerenergy.local',
  });

  // Issue a Whop-linked backup access code (`BEW-XXXX-XXXX-XXXX`)
  const accessCode = await issueWhopAccessCode({
    orderId: order.id,
    email: buyerEmail || 'whop-buyer@biggerenergy.local',
    whopRef,
  });

  if (buyerEmail) {
    const alreadySent = await redis.get<string>(`email:sent:${order.id}`);
    if (!alreadySent) {
      const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL || 'https://biggerenergy.vercel.app')
        .trim()
        .replace(/\/+$/, '');
      const accessUrl = `${baseUrl}/access?token=${encodeURIComponent(token)}&courseId=${encodeURIComponent(courseId)}`;

      try {
        await dispatchEmail({
          to: buyerEmail,
          subject: `Your Bigger Energy Access Code & 1-Click Video Link`,
          html: buildAccessEmailHtml(
            accessUrl,
            `Your Whop payment is confirmed! Click the green button below for instant 1-click access (works for 365 days), OR paste your private Access Code: <strong style="font-family: monospace; font-size: 16px; color: #162300; background: #a2e338; padding: 4px 10px; border-radius: 6px;">${escapeHtml(accessCode)}</strong> at ${escapeHtml(baseUrl)}/?redeem=1.`,
          ),
        });
        await redis.set(`email:sent:${order.id}`, '1', { ex: 60 * 60 * 24 * 400 });
        await patchOrder(order.id, {
          status: 'fulfilled',
          fulfilledAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('[whop/webhook] email dispatch failed:', err);
      }
    }
  } else {
    await patchOrder(order.id, {
      status: 'fulfilled',
      fulfilledAt: new Date().toISOString(),
    });
  }

  await markEventDone(dedupeKey);

  return NextResponse.json({
    received: true,
    newlyIssued: created,
    orderId: order.id,
  });
}
