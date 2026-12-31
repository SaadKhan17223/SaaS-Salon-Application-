import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { ClockInput, CommissionAdjustInput, CommissionRuleInput, DateRangeQuery } from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, IdPipe, Ws, zod, type Workspace } from '../common/http';
import { audit, Clock } from '../common/support';
import { dayRange } from '../common/time';

type Range = z.output<typeof DateRangeQuery>;
const describe = (r: { kind: string; value: number; staffId: string | null; serviceId: string | null }) => ({ kind: r.kind, value: r.value, staffId: r.staffId, serviceId: r.serviceId });

@ApiTags('Workforce')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class WorkforceController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  // ---------- Attendance ----------

  @Get('attendance') @Can('staff.write', 'appointments.own') @Doc('Clock-in and clock-out times')
  attendance(@Ws() ws: Workspace, @Query(zod(DateRangeQuery)) q: Range) {
    const all = ws.permissions.includes('staff.write');
    if (!all && !ws.staffId) throw new AppError(403, 'NO_STAFF_PROFILE');
    return this.db.tenant(ws.businessId, (tx) =>
      tx.staffAttendance.findMany({
        where: { businessId: ws.businessId, clockIn: dayRange(ws.business.timezone, q.from, q.to), ...(all ? {} : { staffId: ws.staffId! }) },
        include: { staff: { select: { id: true, name: true } } },
        orderBy: { clockIn: 'desc' },
        take: 500,
      }),
    );
  }

  @Post('attendance') @Can('staff.write', 'appointments.own') @HttpCode(204) @Doc('Clock in or out. Staff can only do this for themselves', ClockInput)
  async clockInOut(@Ws() ws: Workspace, @Body(zod(ClockInput)) input: z.output<typeof ClockInput>) {
    const staffId = input.staffId ?? ws.staffId;
    if (!staffId) throw new AppError(400, 'NO_STAFF_PROFILE');
    if (staffId !== ws.staffId && !ws.permissions.includes('staff.write')) throw new AppError(403, 'FORBIDDEN');
    const now = this.clock.now();
    await this.db.tenant(ws.businessId, async (tx) => {
      if (!(await tx.staffProfile.count({ where: { id: staffId, businessId: ws.businessId, active: true } }))) throw notFound('staff');
      const open = { businessId: ws.businessId, staffId, clockOut: null };
      if (input.action === 'in') {
        if (await tx.staffAttendance.count({ where: open })) throw new AppError(409, 'ALREADY_CLOCKED_IN');
        await tx.staffAttendance.create({ data: { ...open, clockIn: now } });
      } else {
        const r = await tx.staffAttendance.updateMany({ where: open, data: { clockOut: now } });
        if (!r.count) throw new AppError(409, 'NOT_CLOCKED_IN');
      }
      if (staffId !== ws.staffId) await audit(tx, ws, { action: `attendance.clocked_${input.action}`, resource: 'staff', resourceId: staffId });
    });
  }

  // ---------- Commission ----------

  @Get('commission') @Can('commission.manage', 'commission.own') @Doc('Commission by person, with the services behind it')
  commission(@Ws() ws: Workspace, @Query(zod(DateRangeQuery)) q: Range) {
    const all = ws.permissions.includes('commission.manage');
    if (!all && !ws.staffId) throw new AppError(403, 'NO_STAFF_PROFILE');
    const where = { businessId: ws.businessId, createdAt: dayRange(ws.business.timezone, q.from, q.to), ...(all ? {} : { staffId: ws.staffId! }) };
    return this.db.tenant(ws.businessId, async (tx) => {
      const totals = await tx.commissionEntry.groupBy({ by: ['staffId', 'type'], where, _sum: { amountMinor: true }, _count: true });
      const names = await tx.staffProfile.findMany({ where: { businessId: ws.businessId, id: { in: totals.map((t) => t.staffId) } }, select: { id: true, name: true } });
      return {
        currency: ws.business.currency,
        staff: names.map((n) => {
          const of = (type: string) => totals.find((t) => t.staffId === n.id && t.type === type);
          const earnedMinor = of('EARNED')?._sum.amountMinor ?? 0;
          const adjustedMinor = of('ADJUSTMENT')?._sum.amountMinor ?? 0;
          return { ...n, services: of('EARNED')?._count ?? 0, earnedMinor, adjustedMinor, totalMinor: earnedMinor + adjustedMinor };
        }),
        entries: await tx.commissionEntry.findMany({
          where,
          include: { staff: { select: { name: true } }, service: { select: { serviceName: true, appointment: { select: { reference: true } } } } },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }),
      };
    });
  }

  @Get('commission/rules') @Can('commission.manage') @Doc('Commission rules')
  rules(@Ws() ws: Workspace) {
    return this.db.tenant(ws.businessId, (tx) => tx.commissionRule.findMany({ where: { businessId: ws.businessId } }));
  }

  @Put('commission/rules') @Can('commission.manage') @Doc('Set the rule for one level. Applies to services completed from now on', CommissionRuleInput)
  setRule(@Ws() ws: Workspace, @Body(zod(CommissionRuleInput)) input: z.output<typeof CommissionRuleInput>) {
    const level = { businessId: ws.businessId, staffId: input.staffId, serviceId: input.serviceId };
    return this.db.tenant(ws.businessId, async (tx) => {
      const before = await tx.commissionRule.findFirst({ where: level });
      const rule = before ? await tx.commissionRule.update({ where: { id: before.id }, data: { kind: input.kind, value: input.value } }) : await tx.commissionRule.create({ data: { ...level, kind: input.kind, value: input.value } });
      await audit(tx, ws, { action: 'commission.rule_set', resource: 'commission_rule', resourceId: rule.id, before: before ? describe(before) : undefined, after: describe(rule) });
      return rule;
    });
  }

  @Delete('commission/rules/:id') @Can('commission.manage') @HttpCode(204) @Doc('Remove a rule')
  async removeRule(@Ws() ws: Workspace, @Param('id', IdPipe) id: string) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const before = await tx.commissionRule.findFirst({ where: { id, businessId: ws.businessId } });
      if (!before) throw notFound('rule');
      await tx.commissionRule.delete({ where: { id } });
      await audit(tx, ws, { action: 'commission.rule_removed', resource: 'commission_rule', resourceId: id, before: describe(before) });
    });
  }

  @Post('commission/adjustments') @Can('commission.manage') @Doc('Add or take away commission, with a reason', CommissionAdjustInput)
  adjust(@Ws() ws: Workspace, @Body(zod(CommissionAdjustInput)) input: z.output<typeof CommissionAdjustInput>) {
    return this.db.tenant(ws.businessId, async (tx) => {
      if (!(await tx.staffProfile.count({ where: { id: input.staffId, businessId: ws.businessId } }))) throw notFound('staff');
      const entry = await tx.commissionEntry.create({ data: { ...input, businessId: ws.businessId, type: 'ADJUSTMENT', currency: ws.business.currency, actorId: ws.user.id, createdAt: this.clock.now() } });
      await audit(tx, ws, { action: 'commission.adjusted', resource: 'commission_entry', resourceId: entry.id, reason: input.reason, after: { staffId: input.staffId, amountMinor: input.amountMinor } });
      return entry;
    });
  }
}
