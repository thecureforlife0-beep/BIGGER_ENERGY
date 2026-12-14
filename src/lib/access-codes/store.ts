import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { redis } from '@/lib/redis';
import { VALID_ACCESS_CODE_HASHES } from '@/lib/access-codes/pool';
import { createOrder, patchOrder } from '@/lib/orders/store';
import { issueEntitlement } from '@/lib/entitlements/store';
import { storefrontContent } from '@/lib/course-content';
import { verifyWhopPassWithApi } from '@/lib/whop/client';

const CODE_TTL = 60 * 60 * 24 * 365 * 5; // 5 years
const WHOP_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function normalizeAccessCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function hashAccessCode(normalized: string): string {
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function generateWhopCode(): string {
  const bytes = randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i += 1) {
    out += WHOP_CODE_ALPHABET[bytes[i] % WHOP_CODE_ALPHABET.length];
  }
  return `BEW-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

/**
 * Generates and stores a fresh single-use access code in Redis when a Whop webhook fires.
 * Idempotent per `whopRef` so duplicate webhooks never mint extra codes.
 */
export async function issueWhopAccessCode(params: {
  orderId: string;
  email: string;
  whopRef: string;
}): Promise<string> {
  const existing = await redis.get<string>(`access-code:by-whop:${params.whopRef}`);
  if (existing && typeof existing === 'string') {
    return existing;
  }

  const code = generateWhopCode();
  const hash = hashAccessCode(normalizeAccessCode(code));

  await redis.set(
    `access-code:issued:${hash}`,
    JSON.stringify({
      orderId: params.orderId,
      email: params.email,
      whopRef: params.whopRef,
      createdAt: new Date().toISOString(),
    }),
    { ex: CODE_TTL },
  );
  await redis.set(`access-code:by-whop:${params.whopRef}`, code, { ex: CODE_TTL });

  return code;
}

export interface RedeemResult {
  ok: boolean;
  status: number;
  error?: string;
  token?: string;
  orderId?: string;
  courseId?: string;
}

/**
 * Validates and atomically consumes a single-use access code (from the 200-code Whop pool,
 * a webhook-issued `BEW-...` code, or a live Whop `mem_...`/`pay_...` pass ID).
 */
export async function redeemAccessCode(rawInput: string, buyerEmail?: string): Promise<RedeemResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, status: 400, error: 'Please enter your Whop access code.' };
  }

  const normalized = normalizeAccessCode(trimmed);
  const codeHash = hashAccessCode(normalized);

  let source: 'static_pool' | 'whop_webhook_pool' | 'whop_live_api' | null = null;
  let resolvedEmail = buyerEmail?.trim() || 'whop-pass@biggerenergy.local';
  let claimKeyHash = codeHash;

  if (VALID_ACCESS_CODE_HASHES.has(codeHash)) {
    source = 'static_pool';
  } else {
    const issuedRaw = await redis.get<string | { email?: string }>(`access-code:issued:${codeHash}`);
    if (issuedRaw) {
      source = 'whop_webhook_pool';
      try {
        const parsed =
          typeof issuedRaw === 'string'
            ? (JSON.parse(issuedRaw) as { email?: string })
            : issuedRaw;
        if (parsed?.email) {
          resolvedEmail = parsed.email;
        }
      } catch {
        // Keep default email fallback if record payload is malformed
      }
    } else {
      const apiCheck = await verifyWhopPassWithApi(trimmed);
      if (apiCheck.valid) {
        source = 'whop_live_api';
        claimKeyHash = hashAccessCode(apiCheck.whopRef || trimmed);
        if (apiCheck.email) {
          resolvedEmail = apiCheck.email;
        }
      }
    }
  }

  if (!source) {
    return {
      ok: false,
      status: 404,
      error: 'Invalid access code. Double-check your code from Whop and try again.',
    };
  }

  // Atomic single-use claim — prevents one code from being shared across multiple strangers
  const claim = await redis.set(
    `access-code:used:${claimKeyHash}`,
    JSON.stringify({
      source,
      redeemedAt: new Date().toISOString(),
      email: resolvedEmail,
    }),
    { nx: true, ex: CODE_TTL },
  );

  if (claim !== 'OK') {
    return {
      ok: false,
      status: 409,
      error: 'This access code has already been redeemed. Need help? DM @bigger_chad on Instagram.',
    };
  }

  const courseId = storefrontContent.course.id;
  const order = await createOrder(`whop_code_${claimKeyHash.slice(0, 16)}`, storefrontContent.product.priceUsd);

  await patchOrder(order.id, {
    status: 'fulfilled',
    email: resolvedEmail,
    paymentId: `whop_code_${claimKeyHash.slice(0, 12)}`,
    isTest: false,
    paidAt: new Date().toISOString(),
    fulfilledAt: new Date().toISOString(),
  });

  const { token } = await issueEntitlement({
    orderId: order.id,
    courseId,
    email: resolvedEmail,
  });

  return {
    ok: true,
    status: 200,
    token,
    orderId: order.id,
    courseId,
  };
  }
