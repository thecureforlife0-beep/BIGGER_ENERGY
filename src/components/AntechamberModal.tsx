'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  CreditCard,
  ExternalLink,
  Instagram,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Ticket,
  X,
  Zap,
} from 'lucide-react';
import { storefrontContent } from '@/lib/course-content';
import { getAvailablePaymentProviders } from '@/lib/payments/config';

export type CheckoutPhase = 'idle' | 'preparing' | 'checkout' | 'confirming' | 'fulfilled' | 'error';
export type SheetTab = 'pay' | 'redeem';

interface AntechamberModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartCheckout?: () => void;
  isPreparing?: boolean;
  phase?: CheckoutPhase;
  errorMessage?: string | null;
  embedSlot?: React.ReactNode;
  email?: string;
  onEmailChange?: (email: string) => void;
  emailError?: string | null;
  initialTab?: SheetTab;
  initialCode?: string;
}

export const AntechamberModal = ({
  isOpen,
  onClose,
  onStartCheckout,
  phase = 'idle',
  errorMessage = null,
  embedSlot,
  email = '',
  onEmailChange,
  emailError = null,
  initialTab = 'pay',
  initialCode = '',
}: AntechamberModalProps) => {
  const panelRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [activeTab, setActiveTab] = useState<SheetTab>(initialTab);
  const [accessCode, setAccessCode] = useState(initialCode);
  const [redeemLoading, setRedeemLoading] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [paymegateLoading, setPaymegateLoading] = useState(false);
  const [paymegateError, setPaymegateError] = useState<string | null>(null);
  const autoRedeemedCodeRef = useRef<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      if (initialCode) setAccessCode(initialCode);
      setRedeemError(null);
    }
  }, [isOpen, initialTab, initialCode]);

  useEffect(() => {
    if (isOpen && activeTab === 'redeem') {
      const timer = window.setTimeout(() => {
        document.getElementById('whop-access-code')?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, activeTab]);

  // Auto-verify once when Whop redirect appends ?payment=pay_... or ?membership=mem_...
  useEffect(() => {
    const trimmed = initialCode.trim();
    if (
      !isOpen ||
      activeTab !== 'redeem' ||
      !/^(pay|mem)_[A-Za-z0-9]+$/.test(trimmed) ||
      autoRedeemedCodeRef.current === trimmed
    ) {
      return;
    }
    autoRedeemedCodeRef.current = trimmed;
    setRedeemLoading(true);
    setRedeemError(null);
    void fetch('/api/redeem-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: trimmed }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Could not verify this Whop order yet. Check your email for your BEW- code.');
        }
        window.location.assign(data.redirectUrl || `/my-course/${storefrontContent.course.id}`);
      })
      .catch((err) => {
        setRedeemError(
          err instanceof Error
            ? err.message
            : 'Could not verify Whop redirect automatically. Paste your emailed access code below.',
        );
        setRedeemLoading(false);
      });
  }, [isOpen, activeTab, initialCode]);

  const handleRedeemCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (redeemLoading) return;

    const trimmed = accessCode.trim();
    if (trimmed.length < 4) {
      setRedeemError('Enter your full Whop access code (e.g. BE-XXXX-XXXX-XXXX).');
      return;
    }

    setRedeemError(null);
    setRedeemLoading(true);
    try {
      const res = await fetch('/api/redeem-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: trimmed,
          email: email?.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not verify this access code.');
      }
      window.location.assign(data.redirectUrl || `/my-course/${storefrontContent.course.id}`);
    } catch (err) {
      setRedeemError(
        err instanceof Error ? err.message : 'Unable to redeem code. Please check and retry.',
      );
      setRedeemLoading(false);
    }
  };

  const handlePaymegateCheckout = async () => {
    if (paymegateLoading) return;
    const trimmedEmail = email?.trim() ?? '';
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setPaymegateError('Please enter a valid email address (or leave it blank to enter it on Paymegate).');
      return;
    }

    setPaymegateError(null);
    setPaymegateLoading(true);
    try {
      const res = await fetch('/api/paymegate/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmedEmail ? trimmedEmail : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.checkoutUrl) {
        throw new Error(data?.detail || data?.error || 'Could not initialize Paymegate checkout.');
      }
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      setPaymegateError(
        err instanceof Error ? err.message : 'Unable to initialize Paymegate checkout. Please try again.',
      );
      setPaymegateLoading(false);
    }
  };

  const providers = getAvailablePaymentProviders();
  const bluntProvider = providers.find((p) => p.id === 'blunt');
  const whopProvider = providers.find((p) => p.id === 'whop');
  const paymegateProvider = providers.find((p) => p.id === 'provider_b');

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    panelRef.current
      ?.querySelector<HTMLElement>('button, a, input, [tabindex]:not([tabindex="-1"])')
      ?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (phase !== 'confirming') onClose();
        return;
      }

      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first || !panelRef.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !panelRef.current.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose, phase]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      <button
        type="button"
        aria-label="Close secure access sheet"
        onClick={() => {
          if (phase !== 'confirming') onClose();
        }}
        className="sheet-backdrop absolute inset-0 h-full w-full cursor-default bg-black/50 backdrop-blur-[3px]"
      />

      <section
        ref={panelRef}
        tabIndex={-1}
        className="sheet-panel absolute inset-x-0 bottom-0 mx-auto max-h-[92dvh] w-full max-w-[680px] overflow-y-auto rounded-t-[32px] border-t border-[var(--line)] bg-[var(--surface-strong)] px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3 text-[var(--foreground)] shadow-[0_-24px_100px_rgba(0,0,0,0.24)] sm:px-8"
      >
        <div className="mx-auto mb-5 h-1.5 w-12 rounded-full bg-[var(--line)]" />

        <div className="flex items-start justify-between gap-5">
          <div>
            <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.28em] text-[var(--accent-strong)]">
              {phase === 'fulfilled'
                ? 'Complete'
                : activeTab === 'redeem'
                  ? 'VIP Access Pass'
                  : 'Next step'}
            </p>
            <h2
              id="sheet-title"
              className="max-w-[520px] text-[clamp(1.8rem,7vw,3rem)] font-semibold leading-[0.98] tracking-[-0.055em]"
            >
              {phase === 'fulfilled'
                ? 'Access is ready.'
                : phase === 'confirming'
                  ? 'Confirming payment…'
                  : activeTab === 'redeem'
                    ? 'Enter Access Code.'
                    : 'Unlock Instant Access.'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-[var(--background)] text-[var(--muted)] transition hover:text-[var(--foreground)]"
            aria-label="Close"
          >
            <X size={19} strokeWidth={1.7} />
          </button>
        </div>

        {/* Phase: IDLE or PREPARING */}
        {(phase === 'idle' || phase === 'preparing') && (
          <>
            <div className="mt-6 overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--background)]">
              <div
                className="aspect-[16/6] bg-cover bg-center"
                style={{
                  backgroundImage: "url('/images/hero-4.png')",
                }}
                role="img"
                aria-label="Bigger Energy Masterclass"
              />
              <div className="grid grid-cols-3 gap-3 px-4 py-4 sm:px-6">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--accent-strong)]">01</p>
                  <p className="mt-1 text-xs font-semibold sm:text-sm">Crypto or Whop</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--accent-strong)]">02</p>
                  <p className="mt-1 text-xs font-semibold sm:text-sm">Pay ${storefrontContent.product.priceUsd.toFixed(2)} once</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--accent-strong)]">03</p>
                  <p className="mt-1 text-xs font-semibold sm:text-sm">Watch full video</p>
                </div>
              </div>
            </div>

            {/* Frosted-style Segmented Switcher: Pay vs Redeem Access Code */}
            <div
              role="tablist"
              aria-label="Unlock method"
              className="mt-5 grid grid-cols-2 gap-1.5 rounded-full border border-[var(--line)] bg-[var(--background)] p-1.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'pay'}
                onClick={() => setActiveTab('pay')}
                className={`flex h-11 items-center justify-center gap-2 rounded-full text-xs font-bold transition-colors sm:text-sm ${
                  activeTab === 'pay'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <Zap size={14} />
                <span>Pay ${storefrontContent.product.priceUsd.toFixed(2)}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'redeem'}
                onClick={() => setActiveTab('redeem')}
                className={`flex h-11 items-center justify-center gap-2 rounded-full text-xs font-bold transition-colors sm:text-sm ${
                  activeTab === 'redeem'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <KeyRound size={14} />
                <span>Enter Access Code</span>
              </button>
            </div>

            {activeTab === 'pay' ? (
              <>
                {/* 1. WHOP.COM ACCESS CODE CHECKOUT (HUGE PRIMARY NON-CRYPTO RAIL) */}
                {(whopProvider || storefrontContent.product.whopCheckoutUrl) && (
                  <div className="mt-5 rounded-3xl border border-[var(--line)] bg-[var(--background)] p-5 text-left sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-bold text-[var(--accent-strong)]">
                        <Ticket size={13} />
                        {whopProvider?.badge || 'Cards · Apple Pay · Google Pay · M-Pesa'}
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--muted)]">
                        Via Whop.com
                      </span>
                    </div>

                    <h3 className="mt-3 text-xl font-extrabold tracking-tight text-[var(--foreground)] sm:text-2xl">
                      Get Access via Whop.com
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)] sm:text-sm">
                      Can&apos;t pay with crypto? Pay ${storefrontContent.product.priceUsd.toFixed(2)} securely on Whop with Card, Apple Pay, Google Pay, or M-Pesa, grab your VIP access code, and paste it right back here.
                    </p>

                    <a
                      href={whopProvider?.checkoutUrl || storefrontContent.product.whopCheckoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 flex h-[74px] w-full items-center justify-center gap-3 rounded-full bg-[var(--accent)] px-7 text-center text-base font-extrabold tracking-tight text-[var(--accent-ink)] transition-colors duration-200 active:scale-[0.98] hover:bg-[var(--accent-strong)] sm:h-[80px] sm:text-lg"
                    >
                      <Ticket size={20} strokeWidth={2.4} />
                      <span>Get Access via Whop · ${storefrontContent.product.priceUsd.toFixed(2)}</span>
                      <ExternalLink size={19} strokeWidth={2.4} />
                    </a>

                    <button
                      type="button"
                      onClick={() => setActiveTab('redeem')}
                      className="mt-3 flex h-[48px] w-full items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-5 text-xs font-bold text-[var(--accent-strong)] transition-colors hover:border-[var(--accent)] sm:text-sm"
                    >
                      <KeyRound size={14} />
                      <span>Already got your Whop code? Enter it here</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                )}

                {/* 2. CRYPTO CHECKOUT (BLUNT.CASH) */}
                {bluntProvider && (
                  <div className="mt-4 rounded-3xl border border-[var(--line)] bg-[var(--background)] p-5 text-left sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-bold text-[var(--accent-strong)]">
                        <Zap size={13} className="fill-current" />
                        {bluntProvider.badge}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--muted)]">
                        <Clock size={12} className="text-[var(--accent-strong)]" />
                        {bluntProvider.chains}
                      </span>
                    </div>

                    <h3 className="mt-3 text-lg font-bold text-[var(--foreground)]">
                      Pay Direct Crypto
                    </h3>

                    <a
                      href={bluntProvider.checkoutUrl || storefrontContent.product.paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 flex h-[64px] w-full items-center justify-center gap-3 rounded-full border border-[var(--line)] bg-[var(--surface)] px-7 text-center text-base font-extrabold tracking-tight text-[var(--foreground)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent-strong)] active:scale-[0.98] sm:h-[68px]"
                    >
                      <span>Pay Direct Crypto · ${storefrontContent.product.priceUsd.toFixed(2)}</span>
                      <ExternalLink size={18} strokeWidth={2.4} />
                    </a>
                  </div>
                )}

                {/* 3. OPTIONAL PAYMEGATE BACKUP IF EXPLICITLY ENABLED */}
                {paymegateProvider && (
                  <div className="mt-3.5 rounded-3xl border border-[var(--line)] bg-[var(--background)] p-4 text-left sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--foreground)]">
                        <CreditCard size={13} className="text-[var(--accent-strong)]" />
                        {paymegateProvider.name}
                      </span>
                      <span className="text-[11px] font-semibold text-[var(--muted)]">{paymegateProvider.chains}</span>
                    </div>
                    {onEmailChange && (
                      <div className="mt-3">
                        <label
                          htmlFor="primary-checkout-email"
                          className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]"
                        >
                          <Mail size={12} className="text-[var(--accent-strong)]" />
                          <span>Delivery Email (Optional)</span>
                        </label>
                        <input
                          id="primary-checkout-email"
                          type="email"
                          placeholder="you@example.com"
                          value={email}
                          onChange={(e) => {
                            onEmailChange(e.target.value);
                            if (paymegateError) setPaymegateError(null);
                          }}
                          disabled={paymegateLoading}
                          className="w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)]/50 focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handlePaymegateCheckout}
                      disabled={paymegateLoading}
                      className="mt-3 flex h-[56px] w-full items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-6 text-sm font-bold text-[var(--foreground)] transition-colors duration-200 hover:border-[var(--accent)] hover:text-[var(--accent-strong)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {paymegateLoading ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          <span>Opening Checkout…</span>
                        </>
                      ) : (
                        <>
                          <span>Pay Card / Crypto · ${storefrontContent.product.priceUsd.toFixed(2)}</span>
                          <ExternalLink size={16} />
                        </>
                      )}
                    </button>
                    {(paymegateError || emailError) && (
                      <p className="mt-2.5 text-xs font-medium text-red-400">{paymegateError || emailError}</p>
                    )}
                  </div>
                )}
              </>
            ) : (
              /* TAB: ENTER WHOP ACCESS CODE */
              <form
                onSubmit={handleRedeemCode}
                className="mt-5 rounded-3xl border border-[var(--line)] bg-[var(--background)] p-5 text-left sm:p-6"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-bold text-[var(--accent-strong)]">
                    <KeyRound size={13} />
                    Single-Use Access Code
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--muted)]">
                    Instant Unlock
                  </span>
                </div>

                <h3 className="mt-3 text-lg font-bold text-[var(--foreground)]">
                  Paste your code from Whop.com
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  Just paid on Whop? Check your email (including Spam/Promotions) for your 1-click button or <code className="font-mono text-[var(--foreground)]">BEW-...</code> code, or paste your <code className="font-mono text-[var(--foreground)]">BE-...</code> / <code className="font-mono text-[var(--foreground)]">mem_...</code> pass below to unlock instantly.
                </p>

                <div className="mt-4">
                  <label
                    htmlFor="whop-access-code"
                    className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]"
                  >
                    Access Code
                  </label>
                  <input
                    id="whop-access-code"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="BE-XXXX-XXXX-XXXX"
                    value={accessCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAccessCode(/^(mem|pay)_/i.test(val.trim()) ? val.trim() : val.toUpperCase());
                      if (redeemError) setRedeemError(null);
                    }}
                    disabled={redeemLoading}
                    className="w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3.5 font-mono text-base font-bold uppercase tracking-wider text-[var(--foreground)] placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--muted)]/50 focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                {onEmailChange && (
                  <div className="mt-3">
                    <label
                      htmlFor="redeem-email"
                      className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--muted)]"
                    >
                      <Mail size={12} className="text-[var(--accent-strong)]" />
                      <span>Your Email (Optional)</span>
                    </label>
                    <input
                      id="redeem-email"
                      type="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => onEmailChange(e.target.value)}
                      disabled={redeemLoading}
                      className="w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted)]/50 focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}

                {redeemError && (
                  <p role="alert" className="mt-3 text-xs font-semibold text-red-400">
                    {redeemError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={redeemLoading}
                  className="mt-4 flex h-[72px] w-full items-center justify-center gap-3 rounded-full bg-[var(--accent)] px-7 text-base font-extrabold tracking-tight text-[var(--accent-ink)] transition-colors duration-200 active:scale-[0.98] hover:bg-[var(--accent-strong)] disabled:cursor-not-allowed disabled:opacity-60 sm:h-[78px] sm:text-lg"
                >
                  {redeemLoading ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      <span>Verifying Access Code…</span>
                    </>
                  ) : (
                    <>
                      <span>Unlock Full Video</span>
                      <ArrowRight size={19} strokeWidth={2.4} />
                    </>
                  )}
                </button>

                <a
                  href={whopProvider?.checkoutUrl || storefrontContent.product.whopCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 flex h-[54px] w-full items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-5 text-xs font-extrabold text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-strong)] sm:text-sm"
                >
                  <Ticket size={15} className="text-[var(--accent-strong)]" />
                  <span>Need a code? Get Access via Whop (${storefrontContent.product.priceUsd.toFixed(2)})</span>
                  <ExternalLink size={14} />
                </a>
              </form>
            )}

            {/* Quiet Instagram Support Link (no giant banner directly under submit) */}
            <div className="mt-4 flex items-center justify-center">
              <a
                href={storefrontContent.product.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] transition hover:text-[var(--accent-strong)]"
              >
                <Instagram size={13} />
                <span>Need help? DM {storefrontContent.product.instagramHandle} on Instagram</span>
                <ExternalLink size={12} />
              </a>
            </div>

            <p className="mt-4 text-center text-[11px] leading-relaxed text-[var(--muted)]/75">
              Private access for purchaser only — do not share or redistribute. Digital entertainment &amp; personal-development experience; not medical, psychological, financial, or professional advice.
            </p>
          </>
        )}

        {/* Phase: CHECKOUT (Blunt Embed Active) */}
        {phase === 'checkout' && (
          <div className="mt-6 space-y-4">
            <p className="text-xs text-[var(--muted)]">
              Select your payment asset and sign the transaction from your connected wallet or QR code.
            </p>
            {embedSlot}
          </div>
        )}

        {/* Phase: CONFIRMING */}
        {phase === 'confirming' && (
          <div className="my-10 flex flex-col items-center justify-center rounded-3xl bg-[var(--background)] p-8 text-center">
            <Loader2 size={36} className="animate-spin text-[var(--accent-strong)]" />
            <p className="mt-4 text-base font-semibold text-[var(--foreground)]">Transaction detected</p>
            <p className="mt-2 max-w-sm text-xs leading-5 text-[var(--muted)]">
              Awaiting on-chain finality. Your private entitlement is being generated. Do not close this drawer.
            </p>
          </div>
        )}

        {/* Phase: FULFILLED */}
        {phase === 'fulfilled' && (
          <div className="my-8 rounded-3xl bg-[var(--background)] p-7 text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent-strong)]">
              <Check size={28} strokeWidth={2.5} />
            </div>
            <p className="mt-4 text-lg font-bold text-[var(--foreground)]">Entitlement Activated</p>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Your access is unlocked. Enter the private lesson below.
            </p>
            <a
              href={`/my-course/${storefrontContent.course.id}`}
              className="mt-6 flex h-[72px] w-full items-center justify-center gap-3 rounded-full bg-[var(--accent)] px-8 text-base font-extrabold text-[var(--accent-ink)] transition-colors duration-200 active:scale-[0.98] hover:bg-[var(--accent-strong)] sm:h-[76px] sm:text-lg"
            >
              <ShieldCheck size={18} /> Enter Course Now
            </a>
          </div>
        )}

        {/* Phase: ERROR */}
        {phase === 'error' && (
          <div className="mt-6 rounded-2xl bg-red-950/20 p-5 text-sm text-red-300">
            <p className="font-semibold">Checkout Notice</p>
            <p className="mt-1 text-xs">{errorMessage || 'An error occurred during checkout. Please try again.'}</p>
            <button
              type="button"
              onClick={onStartCheckout}
              className="mt-4 rounded-full bg-[var(--foreground)] px-5 py-2 text-xs font-bold text-[var(--background)]"
            >
              Retry
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
