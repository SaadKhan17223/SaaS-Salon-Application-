import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Invoice } from '@salon/database';
import { AppError } from '../common/errors';

/** A payment event in our own words. No business rule ever sees a provider's status names. */
export interface BillingEvent {
  provider: string;
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'payment.refunded';
  invoiceId: string;
  amountMinor: number;
  currency: string;
  paymentRef: string;
  /** Remembered on the subscription, so renewals can be charged. */
  providerRef?: string;
}
export type CheckoutStep = { type: 'instructions' } | { type: 'redirect'; url: string } | { type: 'sandbox' };

/**
 * One adapter per payment company. Adding a real one means writing this interface and registering
 * it below; subscriptions, invoices and access rules stay as they are.
 */
export interface BillingProvider {
  readonly id: string;
  /** Whether renewals are collected without the owner doing anything. */
  readonly automatic: boolean;
  start(invoice: Invoice): Promise<CheckoutStep>;
  /** Asks for a renewal. The outcome arrives as an event, never as a return value. */
  charge?(invoice: Invoice, providerRef: string): Promise<BillingEvent | null>;
  refund(invoice: Invoice): Promise<BillingEvent>;
  /** Checks the signature against the raw body before anything is parsed. */
  verify?(rawBody: Buffer, headers: Record<string, unknown>): BillingEvent;
}

/** Bank transfer or cash. A finance admin confirms the money arrived. */
class ManualProvider implements BillingProvider {
  readonly id = 'manual';
  readonly automatic = false;
  start = async (): Promise<CheckoutStep> => ({ type: 'instructions' });
  refund = async (i: Invoice): Promise<BillingEvent> => ({ provider: this.id, eventId: `refund:${i.id}`, type: 'payment.refunded', invoiceId: i.id, amountMinor: i.amountMinor, currency: i.currency, paymentRef: i.paymentRef ?? '' });
}

const TOLERANCE_MS = 5 * 60_000;

/**
 * A pretend payment company for tests and the preview site. It signs its messages like a real one,
 * so the whole path is exercised: signature, replay, amount checks, renewal and failure.
 */
export class SandboxProvider implements BillingProvider {
  readonly id = 'sandbox';
  readonly automatic = true;
  constructor(private readonly secret: string) {}

  start = async (): Promise<CheckoutStep> => ({ type: 'sandbox' });
  event = (i: Invoice, type: BillingEvent['type'], suffix: string, providerRef?: string): BillingEvent => ({
    provider: this.id, eventId: `${i.id}:${suffix}`, type, invoiceId: i.id, amountMinor: i.amountMinor, currency: i.currency, paymentRef: `TEST-${i.number}`, providerRef,
  });
  charge = async (i: Invoice, ref: string) => this.event(i, ref === 'card_fails' ? 'payment.failed' : 'payment.succeeded', 'renewal', ref);
  refund = async (i: Invoice) => this.event(i, 'payment.refunded', 'refund');

  sign(body: string, at = Date.now()): string {
    return `t=${at},v1=${createHmac('sha256', this.secret).update(`${at}.${body}`).digest('hex')}`;
  }
  verify(rawBody: Buffer, headers: Record<string, unknown>): BillingEvent {
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(headers['x-sandbox-signature'] ?? ''));
    if (!m || Math.abs(Date.now() - Number(m[1])) > TOLERANCE_MS) throw new AppError(400, 'SIGNATURE_INVALID');
    const good = createHmac('sha256', this.secret).update(`${m[1]}.`).update(rawBody).digest();
    if (!timingSafeEqual(good, Buffer.from(m[2]!, 'hex'))) throw new AppError(400, 'SIGNATURE_INVALID');
    return { ...(JSON.parse(rawBody.toString('utf8')) as BillingEvent), provider: this.id };
  }
}

@Injectable()
export class Providers {
  private readonly all = new Map<string, BillingProvider>();
  constructor() {
    this.all.set('manual', new ManualProvider());
    // Never enable with real customers: it lets a salon "pay" with a button.
    if (process.env.BILLING_SANDBOX === '1') this.all.set('sandbox', new SandboxProvider(`sandbox:${process.env.APP_SECRET}`));
  }
  list(): string[] {
    return [...this.all.keys()];
  }
  get(id: string): BillingProvider {
    const p = this.all.get(id);
    if (!p) throw new AppError(400, 'PROVIDER_UNKNOWN');
    return p;
  }
  sandbox(): SandboxProvider {
    const p = this.all.get('sandbox');
    if (!(p instanceof SandboxProvider)) throw new AppError(404, 'NOT_FOUND');
    return p;
  }
}
