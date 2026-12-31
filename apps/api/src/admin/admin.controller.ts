import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AdminBusinessAction, AdminCreateInput, AdminInvoiceAction, AdminUpdateInput, allowsWork, NoteInput, PlanInput, PlanVersionInput, PlatformSettingsInput, subscriptionAccess } from '@salon/contracts';
import { BillingService, DEFAULT_GRACE_DAYS } from '../billing/billing.service';
import { Providers } from '../billing/providers';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { Doc, IdPipe, Public, zod } from '../common/http';
import { Clock } from '../common/support';
import { Entitlements } from '../tenancy/entitlements';
import { Admin, AdminAccounts, adminAudit, AdminGuard, Power, type CurrentAdmin } from './admin-auth';

const PAGE = 30;
const DAY = 86_400_000;
const ListQuery = z.object({ q: z.string().trim().max(80).default(''), page: z.coerce.number().int().min(1).max(5000).default(1), status: z.string().max(20).default('') });

/**
 * The only code that looks across salons. @Public turns off salon sign-in here; AdminGuard replaces
 * it. Every change writes an audit record in the same transaction or, for billing, right after it.
 */
@ApiTags('Platform admin')
@Public()
@UseGuards(AdminGuard)
@Power('read')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly billing: BillingService,
    private readonly providers: Providers,
    private readonly entitlements: Entitlements,
    private readonly accounts: AdminAccounts,
  ) {}

  @Get('overview') @Doc('Platform numbers')
  async overview() {
    const now = this.clock.now();
    const month = new Date(now.getTime() - 30 * DAY);
    const businesses = await this.db.business.groupBy({ by: ['status'], _count: true });
    const trials = await this.db.trial.findMany({ select: { businessId: true, expiresAt: true } });
    const longer = new Map((await this.db.trialAdjustment.groupBy({ by: ['businessId'], _max: { newExpiresAt: true } })).map((x) => [x.businessId, x._max.newExpiresAt!]));
    const subs = await this.db.subscription.findMany({ include: { planVersion: true } });
    const working = subs.filter((s) => allowsWork(subscriptionAccess(s, now)));
    const everPaid = new Set((await this.db.invoice.findMany({ where: { paidAt: { not: null } }, select: { businessId: true }, distinct: ['businessId'] })).map((i) => i.businessId));
    const ends = trials.map((t) => ({ id: t.businessId, end: (longer.get(t.businessId) ?? t.expiresAt) > t.expiresAt ? longer.get(t.businessId)! : t.expiresAt }));
    const over = ends.filter((t) => t.end <= now || everPaid.has(t.id));
    const lost = (await this.db.subscriptionEvent.findMany({ where: { type: { in: ['expired', 'cancelled', 'refunded'] }, createdAt: { gte: month } }, select: { businessId: true }, distinct: ['businessId'] })).filter((e) => !working.some((s) => s.businessId === e.businessId)).length;
    // Yearly plans count as a twelfth per month. Currencies are never added together.
    const mrr = new Map<string, number>();
    for (const s of working) if (!s.cancelAtPeriodEnd) mrr.set(s.planVersion.currency, (mrr.get(s.planVersion.currency) ?? 0) + s.planVersion.priceMinor / (s.planVersion.interval === 'YEAR' ? 12 : 1));
    return {
      businesses: Object.fromEntries(businesses.map((b) => [b.status, b._count])),
      activeTrials: ends.filter((t) => t.end > now && !working.some((s) => s.businessId === t.id)).length,
      paying: working.length,
      late: working.filter((s) => subscriptionAccess(s, now) !== 'active').length,
      openInvoices: await this.db.invoice.count({ where: { status: 'OPEN' } }),
      failedInvoices: await this.db.invoice.count({ where: { status: 'OPEN', failedAt: { not: null } } }),
      recurring: [...mrr].map(([currency, m]) => ({ currency, mrrMinor: Math.round(m), arrMinor: Math.round(m * 12) })),
      trialConversion: over.length ? over.filter((t) => everPaid.has(t.id)).length / over.length : null,
      churn30d: working.length + lost ? lost / (working.length + lost) : null,
    };
  }

  // ---------- Salons ----------

  @Get('businesses') @Doc('Find salons by name, link, phone or owner email')
  async businesses(@Query(zod(ListQuery)) { q, page, status }: z.output<typeof ListQuery>) {
    const where = {
      ...(['DRAFT', 'ACTIVE', 'SUSPENDED'].includes(status) ? { status: status as 'ACTIVE' } : {}),
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { slug: { contains: q.toLowerCase() } }, { phone: { contains: q } }, { memberships: { some: { role: 'OWNER' as const, user: { email: { contains: q.toLowerCase() } } } } }] } : {}),
    };
    const rows = await this.db.business.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE, include: { memberships: { where: { role: 'OWNER' }, include: { user: { select: { name: true, email: true } } } } } });
    return {
      total: await this.db.business.count({ where }),
      pageSize: PAGE,
      items: await Promise.all(rows.map(async ({ memberships, ...b }) => ({ id: b.id, name: b.name, slug: b.slug, country: b.country, type: b.type, createdAt: b.createdAt, owner: memberships[0]?.user ?? null, access: await this.entitlements.access(b) }))),
    };
  }

  @Get('businesses/:id') @Doc('One salon: people, plan, trial, invoices, events and notes. No customer records')
  async business(@Param('id', IdPipe) id: string) {
    const b = await this.db.business.findUnique({ where: { id }, include: { branches: true, trial: true, memberships: { orderBy: { createdAt: 'asc' }, select: { id: true, role: true, active: true, user: { select: { id: true, name: true, email: true, emailVerifiedAt: true } } } } } });
    if (!b) throw notFound('salon');
    const where = { businessId: id };
    return {
      business: b,
      access: await this.entitlements.access(b),
      usage: await this.entitlements.usage(b),
      adjustments: await this.db.trialAdjustment.findMany({ where, orderBy: { createdAt: 'desc' } }),
      subscription: await this.db.subscription.findUnique({ where, include: { planVersion: { include: { plan: true } } } }),
      invoices: await this.db.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50, include: { planVersion: { include: { plan: true } } } }),
      events: await this.db.subscriptionEvent.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 }),
      notes: await this.db.supportNote.findMany({ where, orderBy: { createdAt: 'desc' } }),
      audit: await this.db.auditLog.findMany({ where: { ...where, channel: 'admin' }, orderBy: { createdAt: 'desc' }, take: 50 }),
    };
  }

  @Post('businesses/:id/actions') @Power('businesses') @HttpCode(204) @Doc('Suspend, reactivate, extend a trial or change plan. A reason is required', AdminBusinessAction)
  async act(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) id: string, @Body(zod(AdminBusinessAction)) input: z.output<typeof AdminBusinessAction>) {
    if (input.action === 'change_plan') {
      const { before } = await this.billing.changePlan(id, input.planVersionId, admin.id, input.reason);
      await adminAudit(this.db, admin, { action: 'subscription.plan_changed', resource: 'business', resourceId: id, businessId: id, reason: input.reason, before: { planVersionId: before }, after: { planVersionId: input.planVersionId } });
      return;
    }
    await this.db.$transaction(async (tx) => {
      const b = await tx.business.findUnique({ where: { id }, include: { trial: true } });
      if (!b) throw notFound('salon');
      const log = { resource: 'business', resourceId: id, businessId: id, reason: input.reason };
      if (input.action === 'extend_trial') {
        if (!b.trial) throw new AppError(409, 'NO_TRIAL');
        const last = await tx.trialAdjustment.findFirst({ where: { businessId: id }, orderBy: { newExpiresAt: 'desc' } });
        const current = last && last.newExpiresAt > b.trial.expiresAt ? last.newExpiresAt : b.trial.expiresAt;
        // An ended trial restarts from today; a running one gets longer.
        const from = Math.max(current.getTime(), this.clock.now().getTime());
        const newExpiresAt = new Date(from + input.days * DAY);
        await tx.trialAdjustment.create({ data: { businessId: id, newExpiresAt, reason: input.reason, actorId: admin.id, createdAt: this.clock.now() } });
        await adminAudit(tx, admin, { ...log, action: 'trial.extended', before: { expiresAt: current }, after: { expiresAt: newExpiresAt } });
        return;
      }
      const [from, to] = input.action === 'suspend' ? (['ACTIVE', 'SUSPENDED'] as const) : (['SUSPENDED', 'ACTIVE'] as const);
      const r = await tx.business.updateMany({ where: { id, status: from }, data: { status: to } });
      if (!r.count) throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: b.status });
      await adminAudit(tx, admin, { ...log, action: `business.${input.action === 'suspend' ? 'suspended' : 'reactivated'}`, before: { status: from }, after: { status: to } });
      await this.billing.tellOwner(tx, id, 'account.changed', `account:${id}:${this.clock.now().toISOString()}`, { status: to });
    });
  }

  @Post('businesses/:id/notes') @Power('notes') @Doc('Add a support note', NoteInput)
  note(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) businessId: string, @Body(zod(NoteInput)) { body }: z.output<typeof NoteInput>) {
    return this.db.supportNote.create({ data: { businessId, body, adminId: admin.id, adminName: admin.name } });
  }

  // ---------- Billing ----------

  @Get('invoices') @Doc('Invoices across salons')
  async invoices(@Query(zod(ListQuery)) { page, status }: z.output<typeof ListQuery>) {
    const where = ['OPEN', 'PAID', 'VOID', 'REFUNDED'].includes(status) ? { status: status as 'OPEN' } : {};
    const rows = await this.db.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE, include: { planVersion: { include: { plan: true } } } });
    const names = new Map((await this.db.business.findMany({ where: { id: { in: rows.map((r) => r.businessId) } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
    return { total: await this.db.invoice.count({ where }), pageSize: PAGE, items: rows.map((r) => ({ ...r, businessName: names.get(r.businessId) ?? '' })) };
  }

  @Post('invoices/:id/actions') @Power('billing') @HttpCode(204) @Doc('Confirm a bank payment, refund or void. A reason is required', AdminInvoiceAction)
  async invoice(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) id: string, @Body(zod(AdminInvoiceAction)) input: z.output<typeof AdminInvoiceAction>) {
    const i = await this.db.invoice.findUnique({ where: { id } });
    if (!i) throw notFound('invoice');
    const by = { actorId: admin.id, reason: input.reason };
    if (input.action === 'mark_paid') {
      if (i.status !== 'OPEN') throw new AppError(409, 'STATUS_NOT_ALLOWED');
      await this.billing.apply({ provider: 'manual', eventId: `paid:${id}`, type: 'payment.succeeded', invoiceId: id, amountMinor: i.amountMinor, currency: i.currency, paymentRef: input.paymentRef }, by);
    } else if (input.action === 'refund') {
      if (i.status !== 'PAID') throw new AppError(409, 'STATUS_NOT_ALLOWED');
      await this.billing.apply(await this.providers.get(i.provider).refund(i), by);
    } else await this.billing.voidInvoice(id, admin.id, input.reason);
    await adminAudit(this.db, admin, { action: `invoice.${input.action}`, resource: 'invoice', resourceId: id, businessId: i.businessId, reason: input.reason, before: { status: i.status }, after: input.action === 'mark_paid' ? { paymentRef: input.paymentRef } : undefined });
  }

  @Get('plans') @Doc('Plans with every price version')
  plans() {
    return this.db.plan.findMany({ include: { versions: { orderBy: { createdAt: 'desc' }, include: { _count: { select: { subscriptions: true } } } } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  @Post('plans') @Power('billing') @Doc('Add a plan', PlanInput)
  addPlan(@Admin() admin: CurrentAdmin, @Body(zod(PlanInput)) input: z.output<typeof PlanInput>) {
    return this.db.$transaction(async (tx) => {
      const p = await tx.plan.create({ data: input });
      await adminAudit(tx, admin, { action: 'plan.created', resource: 'plan', resourceId: p.id, after: input });
      return p;
    });
  }

  @Put('plans/:id') @Power('billing') @Doc('Edit a plan’s text or status', PlanInput)
  editPlan(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) id: string, @Body(zod(PlanInput)) input: z.output<typeof PlanInput>) {
    return this.db.$transaction(async (tx) => {
      const before = await tx.plan.findUnique({ where: { id } });
      if (!before) throw notFound('plan');
      const p = await tx.plan.update({ where: { id }, data: input });
      await adminAudit(tx, admin, { action: 'plan.updated', resource: 'plan', resourceId: id, before: { name: before.name, status: before.status }, after: input });
      return p;
    });
  }

  @Post('plans/:id/versions') @Power('billing') @Doc('Set a price. Existing subscribers keep the one they agreed to', PlanVersionInput)
  addVersion(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) planId: string, @Body(zod(PlanVersionInput)) input: z.output<typeof PlanVersionInput>) {
    return this.db.$transaction(async (tx) => {
      if (!(await tx.plan.count({ where: { id: planId } }))) throw notFound('plan');
      await tx.planVersion.updateMany({ where: { planId, interval: input.interval, currency: input.currency, current: true }, data: { current: false } });
      const v = await tx.planVersion.create({ data: { ...input, planId } });
      await adminAudit(tx, admin, { action: 'plan.priced', resource: 'plan', resourceId: planId, after: input });
      return v;
    });
  }

  // ---------- People, settings, audit ----------

  @Get('users') @Doc('Find salon accounts by name or email')
  users(@Query(zod(ListQuery)) { q }: z.output<typeof ListQuery>) {
    if (q.length < 3) return [];
    return this.db.user.findMany({ where: { OR: [{ email: { contains: q.toLowerCase() } }, { name: { contains: q, mode: 'insensitive' } }] }, take: PAGE, select: { id: true, name: true, email: true, emailVerifiedAt: true, createdAt: true, memberships: { select: { role: true, active: true, business: { select: { id: true, name: true } } } } } });
  }

  @Post('users/:id/sign-out') @Power('businesses') @HttpCode(204) @Doc('End every session of a salon account', NoteInput)
  async signOut(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) userId: string, @Body(zod(NoteInput)) { body }: z.output<typeof NoteInput>) {
    await this.db.$transaction(async (tx) => {
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: this.clock.now() } });
      await adminAudit(tx, admin, { action: 'user.signed_out', resource: 'user', resourceId: userId, reason: body });
    });
  }

  @Get('settings') @Doc('Platform settings')
  async settings() {
    const s = Object.fromEntries((await this.db.platformSetting.findMany()).map((x) => [x.key, x.value]));
    return { bankInstructions: s.bankInstructions ?? '', bankInstructionsUr: s.bankInstructionsUr ?? '', graceDays: s.graceDays ? Number(s.graceDays) : DEFAULT_GRACE_DAYS };
  }

  @Put('settings') @Power('platform') @HttpCode(204) @Doc('Change platform settings', PlatformSettingsInput)
  async saveSettings(@Admin() admin: CurrentAdmin, @Body(zod(PlatformSettingsInput)) { reason, ...input }: z.output<typeof PlatformSettingsInput>) {
    const before = await this.settings();
    await this.db.$transaction(async (tx) => {
      for (const [key, v] of Object.entries(input)) await tx.platformSetting.upsert({ where: { key }, create: { key, value: String(v) }, update: { value: String(v) } });
      await adminAudit(tx, admin, { action: 'settings.updated', resource: 'platform', reason, before, after: input });
    });
  }

  @Get('admins') @Power('platform') @Doc('Administrators')
  admins() {
    return this.db.platformAdmin.findMany({ select: { id: true, name: true, email: true, role: true, active: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
  }

  @Post('admins') @Power('platform') @Doc('Add an administrator. The authenticator secret is shown once', AdminCreateInput)
  addAdmin(@Admin() admin: CurrentAdmin, @Body(zod(AdminCreateInput)) input: z.output<typeof AdminCreateInput>) {
    return this.db.$transaction(async (tx) => {
      const { admin: added, secret, uri } = await this.accounts.create(tx, input);
      await adminAudit(tx, admin, { action: 'admin.created', resource: 'admin', resourceId: added.id, after: { email: input.email, role: input.role } });
      return { secret, uri };
    });
  }

  @Patch('admins/:id') @Power('platform') @HttpCode(204) @Doc('Change role or access', AdminUpdateInput)
  async setAdmin(@Admin() admin: CurrentAdmin, @Param('id', IdPipe) id: string, @Body(zod(AdminUpdateInput)) { reason, ...input }: z.output<typeof AdminUpdateInput>) {
    await this.db.$transaction(async (tx) => {
      // Two admins removing each other at the same moment must not leave none.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin-setup', 0))`;
      const before = await tx.platformAdmin.findUnique({ where: { id } });
      if (!before) throw notFound('admin');
      await tx.platformAdmin.update({ where: { id }, data: input });
      if (!(await tx.platformAdmin.count({ where: { role: 'SUPER_ADMIN', active: true } }))) throw new AppError(409, 'LAST_ADMIN');
      if (!input.active) await tx.adminSession.updateMany({ where: { adminId: id, revokedAt: null }, data: { revokedAt: this.clock.now() } });
      await adminAudit(tx, admin, { action: 'admin.updated', resource: 'admin', resourceId: id, reason, before: { role: before.role, active: before.active }, after: input });
    });
  }

  @Get('audit') @Doc('Audit log, newest first')
  async audit(@Query(zod(ListQuery)) { q, page }: z.output<typeof ListQuery>) {
    const where = q ? { action: { contains: q } } : {};
    const items = await this.db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE });
    const ids = items.flatMap((i) => (i.actorId ? [i.actorId] : []));
    const people = new Map([
      ...(await this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
      ...(await this.db.platformAdmin.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
    ].map((p) => [p.id, p.name]));
    return { total: await this.db.auditLog.count({ where }), pageSize: PAGE, items: items.map((i) => ({ ...i, actorName: (i.actorId && people.get(i.actorId)) || null })) };
  }
}
