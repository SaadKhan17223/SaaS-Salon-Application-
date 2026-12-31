import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { z } from 'zod';
import { CancelSubscriptionInput, CheckoutInput, SandboxInput } from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, During, Public, Ws, zod, type Workspace } from '../common/http';
import { Entitlements } from '../tenancy/entitlements';
import { BillingService } from './billing.service';
import { Providers } from './providers';

@ApiTags('Subscription')
@Controller('w/:businessId/subscription')
@UseGuards(WorkspaceGuard)
@Can('subscription.read')
@During('always')
export class SubscriptionController {
  constructor(
    private readonly db: Db,
    private readonly billing: BillingService,
    private readonly providers: Providers,
    private readonly entitlements: Entitlements,
  ) {}

  @Get() @Doc('Plan, status, usage, invoices and plans on sale')
  async show(@Ws() ws: Workspace) {
    const businessId = ws.businessId;
    const versions = await this.db.planVersion.findMany({ where: { current: true, plan: { status: 'ACTIVE' } }, include: { plan: true }, orderBy: [{ plan: { sortOrder: 'asc' } }, { priceMinor: 'asc' }] });
    // Prices in the salon's own currency when there are any, otherwise in US dollars.
    const own = versions.filter((v) => v.currency === ws.business.currency);
    const settings = Object.fromEntries((await this.db.platformSetting.findMany({ where: { key: { in: ['bankInstructions', 'bankInstructionsUr'] } } })).map((s) => [s.key, s.value]));
    const sub = await this.db.subscription.findUnique({ where: { businessId }, include: { planVersion: { include: { plan: true } } } });
    return {
      access: ws.access,
      subscription: sub && { status: sub.status, provider: sub.provider, currentPeriodEnd: sub.currentPeriodEnd, graceEndsAt: sub.graceEndsAt, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, planVersion: sub.planVersion },
      usage: await this.entitlements.usage(ws.business),
      plans: own.length ? own : versions.filter((v) => v.currency === 'USD'),
      invoices: await this.db.invoice.findMany({ where: { businessId, status: { not: 'VOID' } }, include: { planVersion: { include: { plan: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
      providers: this.providers.list().filter((p) => p !== 'manual' || settings.bankInstructions),
      instructions: { en: settings.bankInstructions ?? '', ur: settings.bankInstructionsUr || settings.bankInstructions || '' },
    };
  }

  @Post('checkout') @Doc('Choose a plan and get an invoice to pay', CheckoutInput)
  checkout(@Ws() ws: Workspace, @Body(zod(CheckoutInput)) input: z.output<typeof CheckoutInput>) {
    if (ws.business.status !== 'ACTIVE') throw new AppError(403, ws.business.status === 'DRAFT' ? 'NOT_ACTIVATED' : 'SUSPENDED');
    return this.billing.checkout(ws.business, input.planVersionId, input.provider, ws.user.id);
  }

  @Post('cancel') @HttpCode(204) @Doc('Stop renewing, or change your mind', CancelSubscriptionInput)
  cancel(@Ws() ws: Workspace, @Body(zod(CancelSubscriptionInput)) input: z.output<typeof CancelSubscriptionInput>) {
    return this.billing.setCancel(ws.businessId, input.cancel, ws.user.id, input.reason);
  }

  /** Preview and tests only. Sends a signed message through the same door a real provider uses. */
  @Post('sandbox') @HttpCode(204) @Doc('Pretend to pay an invoice. Only where the test provider is on', SandboxInput)
  async pretend(@Ws() ws: Workspace, @Body(zod(SandboxInput)) input: z.output<typeof SandboxInput>) {
    const sandbox = this.providers.sandbox();
    const i = await this.db.invoice.findFirst({ where: { id: input.invoiceId, businessId: ws.businessId, provider: 'sandbox' } });
    if (!i) throw notFound('invoice');
    const body = JSON.stringify(
      input.outcome === 'decline' ? sandbox.event(i, 'payment.failed', `declined:${Date.now()}`) : sandbox.event(i, 'payment.succeeded', 'paid', input.outcome === 'pay' ? 'card_works' : 'card_fails'),
    );
    await this.billing.apply(sandbox.verify(Buffer.from(body), { 'x-sandbox-signature': sandbox.sign(body) }));
  }
}

@ApiTags('Webhooks')
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhookController {
  constructor(
    private readonly billing: BillingService,
    private readonly providers: Providers,
  ) {}

  @Post(':provider') @HttpCode(200) @Doc('Payment provider events. Signature required; repeats are ignored')
  async receive(@Param('provider') id: string, @Req() req: Request & { rawBody?: Buffer }) {
    const p = this.providers.get(id);
    if (!p.verify || !req.rawBody) throw new AppError(400, 'SIGNATURE_INVALID');
    await this.billing.apply(p.verify(req.rawBody, req.headers));
    return { received: true };
  }
}
