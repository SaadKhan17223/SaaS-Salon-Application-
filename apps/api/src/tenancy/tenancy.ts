import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post, Put, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import {
  AcceptInviteInput,
  CreateBusinessInput,
  HolidayInput,
  InviteInput,
  normalizePhone,
  SetHoursInput,
  UpdateBusinessInput,
  UpdateMemberInput,
} from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, CurrentUser, Doc, During, IdPipe, Ws, zod, type AuthUser, type Workspace } from '../common/http';
import { audit, Clock, Mailer, mailOnScreen, randomToken, sha256 } from '../common/support';
import { messages } from '../identity/mail-text';
import { TRIAL_DAYS } from './entitlements';

const DAY = 24 * 60 * 60_000;

@Injectable()
export class TenancyService {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly mailer: Mailer,
  ) {}

  async create(user: AuthUser, input: z.output<typeof CreateBusinessInput>) {
    const { branch, ...fields } = input;
    const phone = normalizePhone(input.phone, input.country);
    if (!phone) throw new AppError(400, 'PHONE_INVALID');
    if (await this.db.business.findUnique({ where: { slug: input.slug } })) throw new AppError(409, 'SLUG_TAKEN');
    const drafts = await this.db.membership.count({ where: { userId: user.id, role: 'OWNER', business: { status: 'DRAFT' } } });
    if (drafts >= 3) throw new AppError(409, 'TOO_MANY_DRAFTS');
    const business = await this.db.business.create({
      data: {
        ...fields,
        phone,
        memberships: { create: { userId: user.id, role: 'OWNER' } },
        branches: { create: { ...branch, phone, timezone: input.timezone } },
      },
    });
    return { id: business.id, slug: business.slug };
  }

  /** What still blocks activation. The onboarding screen shows the same list. */
  async missing(ws: Workspace): Promise<string[]> {
    return this.db.tenant(ws.businessId, async (tx) => {
      const [hours, services, staff] = [
        await tx.businessHour.count({ where: { businessId: ws.businessId } }),
        await tx.service.count({ where: { businessId: ws.businessId, active: true } }),
        await tx.staffProfile.count({ where: { businessId: ws.businessId, active: true, services: { some: {} } } }),
      ];
      const out: string[] = [];
      if (!ws.user.emailVerifiedAt) out.push('email');
      if (!hours) out.push('hours');
      if (!services) out.push('services');
      if (!staff) out.push('staff');
      return out;
    });
  }

  async activate(ws: Workspace) {
    if (ws.business.status !== 'DRAFT') return; // Repeat clicks must not touch the trial.
    const missing = await this.missing(ws);
    if (missing.length) throw new AppError(409, 'SETUP_INCOMPLETE', { missing });

    const startedAt = this.clock.now();
    const expiresAt = new Date(startedAt.getTime() + TRIAL_DAYS * DAY);
    // The trial belongs to the business. Its phone number identifies it, so a second workspace,
    // or a second owner email, for the same salon does not get another seven days.
    const identityKey = sha256(`phone:${ws.business.phone}`);

    await this.db.$transaction(async (tx) => {
      const claimed = await tx.business.updateMany({
        where: { id: ws.businessId, status: 'DRAFT' },
        data: { status: 'ACTIVE', activatedAt: startedAt },
      });
      if (!claimed.count) return;
      const granted = await tx.trial.createMany({
        data: [{ businessId: ws.businessId, identityKey, startedAt, expiresAt }],
        skipDuplicates: true,
      });
      await audit(tx, ws, {
        action: granted.count ? 'trial.started' : 'trial.refused_already_used',
        resource: 'business',
        resourceId: ws.businessId,
        after: granted.count ? { startedAt, expiresAt } : undefined,
      });
    });
  }

  async invite(ws: Workspace, input: z.output<typeof InviteInput>) {
    const token = randomToken();
    await this.db.tenant(ws.businessId, async (tx) => {
      const existing = await tx.membership.findFirst({ where: { businessId: ws.businessId, user: { email: input.email } } });
      if (existing) throw new AppError(409, 'ALREADY_MEMBER');
      if (input.staffId) {
        const staff = await tx.staffProfile.findFirst({ where: { id: input.staffId, businessId: ws.businessId } });
        if (!staff) throw notFound('staff');
        if (staff.membershipId) throw new AppError(409, 'STAFF_ALREADY_LINKED');
      }
      // A new invitation replaces any earlier one to the same address.
      await tx.invitation.updateMany({
        where: { businessId: ws.businessId, email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      const row = await tx.invitation.create({
        data: {
          businessId: ws.businessId,
          email: input.email,
          role: input.role,
          permissions: input.role === 'MANAGER' ? input.permissions : [],
          staffId: input.staffId ?? null,
          tokenHash: sha256(token),
          invitedById: ws.user.id,
          expiresAt: new Date(this.clock.now().getTime() + 7 * DAY),
        },
      });
      await audit(tx, ws, { action: 'member.invited', resource: 'invitation', resourceId: row.id, after: { email: input.email, role: input.role } });
    });
    const link = `${process.env.WEB_ORIGIN}/invite#${token}`;
    await this.mailer.send({ to: input.email, ...messages(ws.business.locale).invite(ws.business.name, link) });
    return mailOnScreen() ? link : null;
  }

  async acceptInvite(user: AuthUser, token: string) {
    const now = this.clock.now();
    const where = { tokenHash: sha256(token), acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
    return this.db.$transaction(async (tx) => {
      const inv = await tx.invitation.findFirst({ where });
      if (!inv) throw new AppError(400, 'LINK_EXPIRED');
      if (inv.email !== user.email) throw new AppError(403, 'INVITE_OTHER_EMAIL');
      const claimed = await tx.invitation.updateMany({ where: { ...where, id: inv.id }, data: { acceptedAt: now } });
      if (!claimed.count) throw new AppError(400, 'LINK_EXPIRED');
      const m = await tx.membership.create({
        data: { businessId: inv.businessId, userId: user.id, role: inv.role, permissions: inv.permissions },
      });
      if (inv.staffId) {
        const linked = await tx.staffProfile.updateMany({
          where: { id: inv.staffId, businessId: inv.businessId, membershipId: null },
          data: { membershipId: m.id },
        });
        if (!linked.count) throw new AppError(409, 'STAFF_ALREADY_LINKED');
      }
      await tx.auditLog.create({
        data: {
          businessId: inv.businessId,
          actorId: user.id,
          action: 'member.joined',
          resource: 'membership',
          resourceId: m.id,
          after: { role: inv.role },

        },
      });
      return { businessId: inv.businessId };
    });
  }
}

@ApiTags('Workspaces')
@Controller()
export class BusinessesController {
  constructor(private readonly tenancy: TenancyService) {}

  @Post('businesses') @Doc('Create a draft workspace', CreateBusinessInput)
  create(@CurrentUser() user: AuthUser, @Body(zod(CreateBusinessInput)) input: z.output<typeof CreateBusinessInput>) {
    return this.tenancy.create(user, input);
  }

  @Post('invitations/accept') @HttpCode(200) @Doc('Join a workspace from an emailed invitation', AcceptInviteInput)
  accept(@CurrentUser() user: AuthUser, @Body(zod(AcceptInviteInput)) input: z.output<typeof AcceptInviteInput>) {
    return this.tenancy.acceptInvite(user, input.token);
  }
}

@ApiTags('Workspaces')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class WorkspaceController {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  @Get() @Can() @During('always') @Doc('Workspace, role, permissions and trial status')
  async show(@Ws() ws: Workspace) {
    const branches = await this.db.tenant(ws.businessId, (tx) =>
      tx.branch.findMany({ where: { businessId: ws.businessId }, orderBy: { createdAt: 'asc' } }),
    );
    return { business: ws.business, branches, role: ws.role, permissions: ws.permissions, staffId: ws.staffId, access: ws.access };
  }

  @Patch() @Can('settings.write') @During('setup') @HttpCode(204) @Doc('Update booking settings', UpdateBusinessInput)
  async update(@Ws() ws: Workspace, @Body(zod(UpdateBusinessInput)) input: z.output<typeof UpdateBusinessInput>) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const before = Object.fromEntries(Object.keys(input).map((k) => [k, ws.business[k as keyof typeof ws.business]]));
      await tx.business.update({ where: { id: ws.businessId }, data: input });
      await audit(tx, ws, { action: 'settings.updated', resource: 'business', resourceId: ws.businessId, before, after: input });
    });
  }

  @Get('setup') @Can('settings.write') @During('always') @Doc('What is missing before activation')
  async setup(@Ws() ws: Workspace) {
    return { missing: await this.tenancy.missing(ws) };
  }

  @Post('activate') @Can('settings.write') @During('always') @HttpCode(204) @Doc('Open the workspace and start the 7-day trial')
  activate(@Ws() ws: Workspace) {
    if (ws.role !== 'OWNER') throw new AppError(403, 'FORBIDDEN');
    return this.tenancy.activate(ws);
  }

  @Get('branches/:branchId/hours') @Can() @During('setup') @Doc('Opening hours and holidays')
  hours(@Ws() ws: Workspace, @Param('branchId', IdPipe) branchId: string) {
    const where = { businessId: ws.businessId, branchId };
    return this.db.tenant(ws.businessId, async (tx) => ({
      hours: await tx.businessHour.findMany({ where, orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }),
      holidays: await tx.holiday.findMany({ where, orderBy: { date: 'asc' } }),
    }));
  }

  @Put('branches/:branchId/hours') @Can('settings.write') @During('setup') @HttpCode(204) @Doc('Replace weekly opening hours', SetHoursInput)
  async setHours(@Ws() ws: Workspace, @Param('branchId', IdPipe) branchId: string, @Body(zod(SetHoursInput)) input: z.output<typeof SetHoursInput>) {
    const where = { businessId: ws.businessId, branchId };
    await this.db.tenant(ws.businessId, async (tx) => {
      if (!(await tx.branch.count({ where: { id: branchId, businessId: ws.businessId } }))) throw notFound('branch');
      await tx.businessHour.deleteMany({ where });
      await tx.businessHour.createMany({ data: input.hours.map((h) => ({ ...h, ...where })) });
    });
  }

  @Post('branches/:branchId/holidays') @Can('settings.write') @During('setup') @Doc('Close for a day', HolidayInput)
  addHoliday(@Ws() ws: Workspace, @Param('branchId', IdPipe) branchId: string, @Body(zod(HolidayInput)) input: z.output<typeof HolidayInput>) {
    return this.db.tenant(ws.businessId, (tx) =>
      tx.holiday.create({ data: { businessId: ws.businessId, branchId, name: input.name, date: new Date(`${input.date}T00:00:00Z`) } }),
    );
  }

  @Delete('holidays/:id') @Can('settings.write') @During('setup') @HttpCode(204) @Doc('Remove a closed day')
  async removeHoliday(@Ws() ws: Workspace, @Param('id', IdPipe) id: string) {
    await this.db.tenant(ws.businessId, (tx) => tx.holiday.deleteMany({ where: { id, businessId: ws.businessId } }));
  }

  @Get('members') @Can('members.manage') @During('setup') @Doc('Members and open invitations')
  members(@Ws() ws: Workspace) {
    return this.db.tenant(ws.businessId, async (tx) => ({
      members: await tx.membership.findMany({
        where: { businessId: ws.businessId },
        select: { id: true, role: true, permissions: true, active: true, user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      invitations: await tx.invitation.findMany({
        where: { businessId: ws.businessId, acceptedAt: null, revokedAt: null, expiresAt: { gt: this.clock.now() } },
        select: { id: true, email: true, role: true, expiresAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    }));
  }

  @Post('invitations') @Can('members.manage') @During('setup') @HttpCode(204) @Doc('Invite a team member by email', InviteInput)
  async invite(@Ws() ws: Workspace, @Body(zod(InviteInput)) input: z.output<typeof InviteInput>, @Res({ passthrough: true }) res: Response) {
    const link = await this.tenancy.invite(ws, input);
    if (!link) return;
    res.status(200);
    return { link };
  }

  @Patch('members/:id') @Can('members.manage') @During('setup') @HttpCode(204) @Doc('Remove or restore access', UpdateMemberInput)
  async setMember(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(UpdateMemberInput)) input: z.output<typeof UpdateMemberInput>) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const m = await tx.membership.findFirst({ where: { id, businessId: ws.businessId } });
      if (!m) throw notFound('member');
      if (m.role === 'OWNER') throw new AppError(409, 'OWNER_REQUIRED');
      await tx.membership.update({ where: { id }, data: { active: input.active } });
      await audit(tx, ws, {
        action: input.active ? 'member.restored' : 'member.removed',
        resource: 'membership',
        resourceId: id,
        reason: input.reason,
        before: { active: m.active },
        after: { active: input.active },
      });
    });
  }

  @Get('export') @Can('data.export') @During('always') @Doc('Download all customers, services and appointments')
  export(@Ws() ws: Workspace) {
    const where = { businessId: ws.businessId };
    return this.db.tenant(ws.businessId, async (tx) => {
      const data = {
        exportedAt: this.clock.now(),
        business: ws.business,
        customers: await tx.customer.findMany({ where, include: { notes: true, consents: true } }),
        services: await tx.service.findMany({ where }),
        staff: await tx.staffProfile.findMany({ where }),
        payments: await tx.salonPayment.findMany({ where, include: { refunds: true } }),
        invoices: await tx.invoice.findMany({ where }),
        commission: await tx.commissionEntry.findMany({ where }),
        attendance: await tx.staffAttendance.findMany({ where }),
        appointments: await tx.appointment.findMany({ where, omit: { idempotencyKey: true, idempotencyHash: true }, include: { services: true, events: true } }),
      };
      await audit(tx, ws, { action: 'data.exported', resource: 'business', resourceId: ws.businessId, after: { customers: data.customers.length, appointments: data.appointments.length } });
      return data;
    });
  }
}
