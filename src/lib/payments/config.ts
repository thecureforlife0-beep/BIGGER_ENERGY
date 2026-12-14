import { storefrontContent } from '@/lib/course-content';
import type { PaymentConfig, PaymentProviderOption, ActiveProviderMode } from './types';

const rawMode = (
  process.env.NEXT_PUBLIC_ACTIVE_PAYMENT_PROVIDER ?? 'blunt_and_whop'
).toLowerCase();

const activeMode: ActiveProviderMode =
  rawMode === 'blunt' ||
  rawMode === 'whop' ||
  rawMode === 'blunt_and_whop' ||
  rawMode === 'provider_b' ||
  rawMode === 'both'
    ? rawMode
    : 'blunt_and_whop';

const rawChains = process.env.NEXT_PUBLIC_BLUNT_ACCEPTED_CHAINS ?? 'base,sol';
const acceptedChains = rawChains.split(',').map((s) => s.trim()).filter(Boolean);

const providerBPaymentUrl =
  process.env.NEXT_PUBLIC_PROVIDER_B_PAYMENT_URL ||
  process.env.PAYMEGATE_CHECKOUT_URL ||
  'https://www.paymegate.com/checkout/884a31cd-6589-449e-90a8-da36aa5469ef';

const isPaymegate =
  (process.env.SECONDARY_PAYMENT_PROVIDER ?? '').toLowerCase() === 'paymegate' ||
  Boolean(process.env.PAYMEGATE_CHECKOUT_URL || process.env.PAYMEGATE_API_KEY);

export const paymentConfig: PaymentConfig = {
  activeMode,
  productPriceUsd: storefrontContent.product.priceUsd,
  productCurrency: 'USD',
  blunt: {
    enabled: activeMode === 'blunt' || activeMode === 'blunt_and_whop' || activeMode === 'both',
    merchantId: process.env.NEXT_PUBLIC_BLUNT_MERCHANT_ID ?? 'ed70a7cd-999a-46ac-8b3e-3c48c1cdafe6',
    publicKey: process.env.NEXT_PUBLIC_BLUNT_PUBLIC_KEY ?? '',
    mode: process.env.NEXT_PUBLIC_BLUNT_MODE === 'live' ? 'live' : 'test',
    paymentUrl: storefrontContent.product.paymentUrl,
    acceptedChains,
  },
  whop: {
    enabled: activeMode === 'whop' || activeMode === 'blunt_and_whop' || activeMode === 'both',
    name: 'Whop Pass',
    badge: 'Cards · Apple Pay · Google Pay · M-Pesa',
    rails: 'Instant Access Code Delivery',
    checkoutUrl: storefrontContent.product.whopCheckoutUrl,
  },
  providerB: {
    enabled: activeMode === 'provider_b' || activeMode === 'both',
    name:
      process.env.NEXT_PUBLIC_PROVIDER_B_NAME ??
      (isPaymegate ? 'Paymegate' : 'Alternative Checkout'),
    badge:
      process.env.NEXT_PUBLIC_PROVIDER_B_BADGE ??
      (isPaymegate ? 'Cards · Apple Pay · Google Pay · Crypto' : 'Direct Crypto / Card Rail'),
    chains:
      process.env.NEXT_PUBLIC_PROVIDER_B_CHAINS ??
      (isPaymegate ? 'Visa · Mastercard · Coinbase · Crypto' : 'Arbitrum · Base · Solana · ETH'),
    publicKey: process.env.NEXT_PUBLIC_PROVIDER_B_PUBLIC_KEY ?? '',
    paymentUrl: providerBPaymentUrl,
    mode: process.env.NEXT_PUBLIC_PROVIDER_B_MODE === 'live' ? 'live' : 'test',
  },
};

export function getAvailablePaymentProviders(): PaymentProviderOption[] {
  const options: PaymentProviderOption[] = [];

  if (paymentConfig.blunt.enabled) {
    options.push({
      id: 'blunt',
      name: 'Blunt.cash',
      badge: 'Direct Crypto Checkout',
      chains: 'Arbitrum · Base · Solana · ETH',
      checkoutUrl: paymentConfig.blunt.paymentUrl,
      isPrimary: activeMode === 'blunt' || activeMode === 'blunt_and_whop',
    });
  }

  if (paymentConfig.whop.enabled && paymentConfig.whop.checkoutUrl) {
    options.push({
      id: 'whop',
      name: paymentConfig.whop.name,
      badge: paymentConfig.whop.badge,
      chains: paymentConfig.whop.rails,
      checkoutUrl: paymentConfig.whop.checkoutUrl,
      isPrimary: activeMode === 'whop',
    });
  }

  if (paymentConfig.providerB.enabled && paymentConfig.providerB.paymentUrl) {
    options.push({
      id: 'provider_b',
      name: paymentConfig.providerB.name,
      badge: paymentConfig.providerB.badge,
      chains: paymentConfig.providerB.chains,
      checkoutUrl: paymentConfig.providerB.paymentUrl,
      isPrimary: activeMode === 'provider_b',
    });
  }

  return options;
}
