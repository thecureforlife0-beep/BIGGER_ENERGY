import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

const WHOP_API_BASE = 'https://api.whop.com/api/v1';

export interface WhopWebhookEvent {
  id: string;
  type: string;
  api_version?: string;
  timestamp?: string;
  company_id?: string;
  account_id?: string;
  data: Record<string, unknown>;
}

/**
 * Verifies a Whop Standard Webhooks payload.
 * Whop secrets start with `ws_` and MUST be used as raw UTF-8 bytes (not base64-decoded).
 * Signed string: `${webhook-id}.${webhook-timestamp}.${rawBody}`
 */
export function verifyWhopWebhookSignature(
  rawBody: string,
  headers: Headers,
  secret: string,
): boolean {
  const webhookId = headers.get('webhook-id')?.trim();
  const webhookTimestamp = headers.get('webhook-timestamp')?.trim();
  const webhookSignature = headers.get('webhook-signature')?.trim();

  if (!webhookId || !webhookTimestamp || !webhookSignature || !secret) {
    return false;
  }

  // Enforce 5-minute replay tolerance
  const tsNum = Number(webhookTimestamp);
  if (!Number.isFinite(tsNum)) {
    return false;
  }
  const tsMs = tsNum > 1e11 ? tsNum : tsNum * 1000;
  if (Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
    return false;
  }

  const signedContent = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const expectedB64 = createHmac('sha256', secret).update(signedContent, 'utf8').digest('base64');
  const expectedBuf = Buffer.from(expectedB64, 'utf8');

  // Header may contain multiple space-delimited signatures like "v1,abc= v1,def="
  const candidates = webhookSignature.split(/\s+/);
  for (const candidate of candidates) {
    const [version, sig] = candidate.split(',', 2);
    if (version !== 'v1' || !sig) continue;
    try {
      const actualBuf = Buffer.from(sig.trim(), 'utf8');
      if (actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)) {
        return true;
      }
    } catch {
      // Ignore malformed candidate and check remaining signatures
    }
  }

  return false;
}

export interface WhopVerificationResult {
  valid: boolean;
  email?: string;
  whopRef?: string;
  reason?: string;
}

function matchesConfiguredProductOrCompany(payload: Record<string, unknown>): boolean {
  const expectedProductId = (process.env.WHOP_PRODUCT_ID ?? 'prod_PCSzTvSf4CUTo').trim();
  const expectedCompanyId = (process.env.WHOP_COMPANY_ID ?? 'biz_hOajOGF4WEGBeU').trim();

  const productObj = payload.product as Record<string, unknown> | undefined;
  const companyObj = payload.company as Record<string, unknown> | undefined;
  const productId = String(payload.product_id ?? productObj?.id ?? '').trim();
  const companyId = String(
    payload.company_id ?? payload.account_id ?? companyObj?.id ?? '',
  ).trim();

  if (expectedProductId && productId && productId !== expectedProductId) {
    return false;
  }
  if (expectedCompanyId && companyId && companyId !== expectedCompanyId) {
    return false;
  }
  return true;
}

/**
 * Fallback email resolver when a Whop webhook omits `customer_email` / `user.email`.
 */
export async function fetchWhopEmailFallback(ids: {
  paymentId?: string;
  membershipId?: string;
  userId?: string;
}): Promise<string> {
  const apiKey = process.env.WHOP_API_KEY?.trim();
  if (!apiKey) return '';

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };

  const tryFetch = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetch(`${WHOP_API_BASE}${path}`, { headers, cache: 'no-store' });
      if (!res.ok) return null;
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  if (ids.paymentId?.startsWith('pay_')) {
    const pay = await tryFetch(`/payments/${encodeURIComponent(ids.paymentId)}`);
    const userObj = pay?.user as Record<string, unknown> | undefined;
    const email = String(pay?.customer_email ?? userObj?.email ?? '').trim();
    if (email) return email;
  }

  if (ids.membershipId?.startsWith('mem_')) {
    const mem = await tryFetch(`/memberships/${encodeURIComponent(ids.membershipId)}`);
    const userObj = mem?.user as Record<string, unknown> | undefined;
    const email = String(userObj?.email ?? mem?.email ?? '').trim();
    if (email) return email;
  }

  if (ids.userId?.startsWith('user_')) {
    const usr = await tryFetch(`/users/${encodeURIComponent(ids.userId)}`);
    const email = String(usr?.email ?? '').trim();
    if (email) return email;
  }

  return '';
}

/**
 * Verifies a Whop membership ID (`mem_...`) or payment ID (`pay_...`)
 * against the live Whop v1 API when a buyer pastes their Whop receipt/pass ID directly.
 */
export async function verifyWhopPassWithApi(rawCode: string): Promise<WhopVerificationResult> {
  const apiKey = process.env.WHOP_API_KEY?.trim();
  if (!apiKey) {
    return { valid: false, reason: 'whop_api_key_not_configured' };
  }

  const trimmed = rawCode.trim();
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };

  // 1. Direct membership ID lookup (`mem_...`)
  if (/^mem_[A-Za-z0-9]+$/.test(trimmed)) {
    try {
      const res = await fetch(`${WHOP_API_BASE}/memberships/${encodeURIComponent(trimmed)}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const mem = (await res.json()) as Record<string, unknown>;
        const status = String(mem.status ?? '').toLowerCase();
        if (
          (status === 'active' || status === 'completed' || status === 'trialing') &&
          matchesConfiguredProductOrCompany(mem)
        ) {
          const userObj = mem.user as Record<string, unknown> | undefined;
          return {
            valid: true,
            whopRef: String(mem.id ?? trimmed),
            email: typeof userObj?.email === 'string' ? userObj.email : undefined,
          };
        }
      }
    } catch (err) {
      console.error('[whop] membership lookup failed:', err);
    }
  }

  // 2. Direct payment ID lookup (`pay_...`)
  if (/^pay_[A-Za-z0-9]+$/.test(trimmed)) {
    try {
      const res = await fetch(`${WHOP_API_BASE}/payments/${encodeURIComponent(trimmed)}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const pay = (await res.json()) as Record<string, unknown>;
        const status = String(pay.status ?? '').toLowerCase();
        const substatus = String(pay.substatus ?? '').toLowerCase();
        if (
          (status === 'paid' ||
            status === 'succeeded' ||
            status === 'completed' ||
            substatus === 'succeeded') &&
          matchesConfiguredProductOrCompany(pay)
        ) {
          const userObj = pay.user as Record<string, unknown> | undefined;
          const membershipObj = pay.membership as Record<string, unknown> | undefined;
          return {
            valid: true,
            // Prefer canonical membership ID if present so webhook + redirect share claim key
            whopRef: String(membershipObj?.id ?? pay.membership_id ?? pay.id ?? trimmed),
            email:
              typeof pay.customer_email === 'string'
                ? pay.customer_email
                : typeof userObj?.email === 'string'
                  ? userObj.email
                  : undefined,
          };
        }
      }
    } catch (err) {
      console.error('[whop] payment lookup failed:', err);
    }
  }

  return { valid: false };
}
