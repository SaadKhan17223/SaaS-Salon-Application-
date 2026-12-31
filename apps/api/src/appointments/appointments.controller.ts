import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DateTime } from 'luxon';
import type { z } from 'zod';
import { AvailabilityQuery, CreateAppointmentInput, ListAppointmentsQuery, MoveAvailabilityQuery, RescheduleInput, StatusInput, WalkInInput } from '@salon/contracts';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, IdPipe, Ws, zod, type Workspace } from '../common/http';
import { Clock } from '../common/support';
import { Scheduler } from '../scheduling/scheduler';
import { AppointmentsService, type Actor } from './appointments.service';

const actorOf = (ws: Workspace): Actor => ({ kind: 'USER', id: ws.user.id, name: ws.user.name });
const MINUTE = 60_000;

@ApiTags('Appointments')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class AppointmentsController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly scheduler: Scheduler,
    private readonly appointments: AppointmentsService,
  ) {}

  /** Staff without the wider permission only ever see their own work, and no contact details. */
  private scope(ws: Workspace) {
    const all = ws.permissions.includes('appointments.read');
    if (!all && !ws.staffId) throw new AppError(403, 'NO_STAFF_PROFILE');
    return {
      where: { businessId: ws.businessId, ...(all ? {} : { services: { some: { staffId: ws.staffId! } } }) },
      include: { customer: { select: { id: true, name: true, phone: all } }, services: { orderBy: { position: 'asc' }, include: { staff: { select: { id: true, name: true } } } } },
      omit: { idempotencyKey: true, idempotencyHash: true },
    } as const;
  }

  private range(ws: Workspace, from: string, to: string) {
    const zone = ws.business.timezone;
    return {
      gte: DateTime.fromISO(from, { zone }).startOf('day').toJSDate(),
      lt: DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf('day').toJSDate(),
    };
  }

  @Get('overview') @Can('appointments.read') @Doc("Today's numbers and next appointments")
  overview(@Ws() ws: Workspace) {
    const today = DateTime.fromJSDate(this.clock.now(), { zone: ws.business.timezone }).toISODate()!;
    const startsAt = this.range(ws, today, today);
    const { where, include, omit } = this.scope(ws);
    return this.db.tenant(ws.businessId, async (tx) => {
      const groups = await tx.appointment.groupBy({ by: ['status'], where: { ...where, startsAt }, _count: true, _sum: { priceMinor: true } });
      return {
        date: today,
        counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
        // Value of finished services at list price. Payments arrive in phase 6; this is not cash received.
        completedValueMinor: groups.find((g) => g.status === 'COMPLETED')?._sum.priceMinor ?? 0,
        customers: await tx.customer.count({ where: { businessId: ws.businessId } }),
        next: await tx.appointment.findMany({
          where: { ...where, status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] }, endsAt: { gt: this.clock.now() } },
          include,
          omit,
          orderBy: { startsAt: 'asc' },
          take: 6,
        }),
      };
    });
  }

  @Get('availability') @Can('appointments.write') @Doc('Free times for a service on a date')
  availability(@Ws() ws: Workspace, @Query(zod(AvailabilityQuery)) q: z.output<typeof AvailabilityQuery>) {
    return this.db.tenant(ws.businessId, async (tx) =>
      this.scheduler.slots(tx, ws.business, await this.scheduler.parts(tx, ws.businessId, q.services), q.date, { notBefore: this.clock.now() }),
    );
  }

  @Get('appointments/:id/availability') @Can('appointments.write') @Doc('Times this appointment could move to')
  moveAvailability(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Query(zod(MoveAvailabilityQuery)) q: z.output<typeof MoveAvailabilityQuery>) {
    return this.db.tenant(ws.businessId, async (tx) => {
      const a = await this.appointments.find(tx, ws.businessId, id);
      return this.scheduler.slots(tx, ws.business, this.appointments.movable(a, q.staff), q.date, { notBefore: this.clock.now(), ignoreAppointmentId: a.id });
    });
  }

  @Get('appointments') @Can('appointments.read', 'appointments.own') @Doc('Appointments between two local dates')
  list(@Ws() ws: Workspace, @Query(zod(ListAppointmentsQuery)) q: z.output<typeof ListAppointmentsQuery>) {
    const days = DateTime.fromISO(q.to).diff(DateTime.fromISO(q.from), 'days').days;
    if (days < 0 || days > 31) throw new AppError(400, 'RANGE_INVALID', { maxDays: 31 });
    const { where, include, omit } = this.scope(ws);
    return this.db.tenant(ws.businessId, (tx) =>
      tx.appointment.findMany({
        // AND, so a staffId filter can narrow a staff member's scope but never widen it.
        where: { AND: [where, { startsAt: this.range(ws, q.from, q.to), status: q.status, ...(q.staffId ? { services: { some: { staffId: q.staffId } } } : {}) }] },
        include,
        omit,
        orderBy: { startsAt: 'asc' },
      }),
    );
  }

  @Get('appointments/:id') @Can('appointments.read', 'appointments.own') @Doc('One appointment with its history')
  async show(@Ws() ws: Workspace, @Param('id', IdPipe) id: string) {
    const { where, include, omit } = this.scope(ws);
    const a = await this.db.tenant(ws.businessId, (tx) =>
      tx.appointment.findFirst({ where: { ...where, id }, omit, include: { ...include, events: { orderBy: { createdAt: 'asc' } } } }),
    );
    if (!a) throw notFound('appointment');
    return a;
  }

  private customer(ws: Workspace, id: string) {
    return async (tx: Tx) => {
      const c = await tx.customer.findFirst({ where: { id, businessId: ws.businessId }, select: { id: true } });
      if (!c) throw notFound('customer');
      return c.id;
    };
  }

  @Post('appointments') @Can('appointments.write') @Doc('Book for a customer. Send Idempotency-Key to make retries safe', CreateAppointmentInput)
  create(@Ws() ws: Workspace, @Body(zod(CreateAppointmentInput)) input: z.output<typeof CreateAppointmentInput>, @Headers('idempotency-key') key?: string) {
    const startsAt = new Date(input.startsAt);
    if (startsAt.getTime() < this.clock.now().getTime() - 5 * MINUTE) throw new AppError(400, 'SLOT_PAST');
    return this.appointments.book(ws.business, {
      ...input,
      startsAt,
      source: 'FRONT_DESK',
      status: 'CONFIRMED',
      actor: actorOf(ws),
      customer: this.customer(ws, input.customerId),
      idempotency: key ? { key: key.slice(0, 100), body: input } : undefined,
    });
  }

  @Post('walk-ins') @Can('appointments.write') @Doc('Seat a customer now, already checked in', WalkInInput)
  walkIn(@Ws() ws: Workspace, @Body(zod(WalkInInput)) input: z.output<typeof WalkInInput>, @Headers('idempotency-key') key?: string) {
    return this.appointments.book(ws.business, {
      ...input,
      startsAt: new Date(Math.floor(this.clock.now().getTime() / MINUTE) * MINUTE),
      source: 'WALK_IN',
      status: 'CHECKED_IN',
      actor: actorOf(ws),
      customer: this.customer(ws, input.customerId),
      idempotency: key ? { key: key.slice(0, 100), body: input } : undefined,
    });
  }

  @Post('appointments/:id/status') @Can('appointments.write', 'appointments.own') @HttpCode(204) @Doc('Move an appointment to its next status', StatusInput)
  async status(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(StatusInput)) input: z.output<typeof StatusInput>) {
    await this.db.tenant(ws.businessId, async (tx) => {
      const a = await this.appointments.find(tx, ws.businessId, id);
      if (!ws.permissions.includes('appointments.write')) {
        if (!a.services.some((s) => s.staffId === ws.staffId)) throw notFound('appointment');
        // Staff run the service itself. Confirming, cancelling and no-shows stay with the front desk.
        if (input.status !== 'IN_PROGRESS' && input.status !== 'COMPLETED') throw new AppError(403, 'FORBIDDEN');
        // Completing releases everyone's time, so it belongs to whoever does the last service.
        if (input.status === 'COMPLETED' && a.services.at(-1)!.staffId !== ws.staffId) throw new AppError(409, 'SERVICES_REMAIN');
      }
      await this.appointments.setStatus(tx, a, input.status, actorOf(ws), input.reason);
    });
  }

  @Post('appointments/:id/reschedule') @Can('appointments.write') @HttpCode(204) @Doc('Move to another time or staff member', RescheduleInput)
  async reschedule(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(RescheduleInput)) input: z.output<typeof RescheduleInput>) {
    const startsAt = new Date(input.startsAt);
    if (startsAt < this.clock.now()) throw new AppError(400, 'SLOT_PAST');
    await this.db.tenant(ws.businessId, async (tx) => {
      const a = await this.appointments.find(tx, ws.businessId, id);
      await this.appointments.reschedule(tx, ws.business, a, { startsAt, staff: input.staff }, actorOf(ws), input.reason);
    });
  }
}
