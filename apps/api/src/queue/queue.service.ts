import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { QueueActionInput, QueueAddInput } from '@salon/contracts';
import type { Business, QueueEntry } from '@salon/database';
import { AppointmentsService, type Actor } from '../appointments/appointments.service';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { Clock } from '../common/support';
import { localDate } from '../common/time';
import { estimateQueue, type Part } from '../scheduling/availability';
import { Scheduler } from '../scheduling/scheduler';

const utcDate = (d: string) => new Date(`${d}T00:00:00Z`);
const OPEN = ['WAITING', 'PAUSED'] as const;

@Injectable()
export class QueueService {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly scheduler: Scheduler,
    private readonly appointments: AppointmentsService,
  ) {}

  private today(b: Business) {
    return localDate(this.clock.now(), b.timezone);
  }

  /** Today's queue in order, with an estimated start for everyone waiting. */
  async board(tx: Tx, b: Business) {
    const date = this.today(b);
    const entries = await tx.queueEntry.findMany({
      where: { businessId: b.id, date: utcDate(date) },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        staff: { select: { id: true, name: true } },
        appointment: { select: { id: true, status: true, startsAt: true, endsAt: true, services: { orderBy: { position: 'asc' }, select: { serviceName: true, staff: { select: { id: true, name: true } } } } } },
        events: { where: { reason: { not: null } }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: [{ position: 'asc' }, { number: 'asc' }],
    });
    const services = await tx.service.findMany({ where: { businessId: b.id, id: { in: entries.flatMap((e) => e.serviceIds) } } });
    const waiting = entries.filter((e) => e.status === 'WAITING');
    const visits = waiting.map((e): Part[] =>
      e.serviceIds.flatMap((id) => {
        const s = services.find((x) => x.id === id);
        return s ? [{ serviceId: id, staffId: e.staffId, durationMin: s.durationMin, bufferMin: s.bufferMin }] : [];
      }),
    );
    const people = waiting.length ? await this.scheduler.people(tx, b.id, visits.flat(), date) : [];
    const starts = estimateQueue(this.clock.now().getTime(), visits, people);
    const rank = { IN_SERVICE: 0, WAITING: 1, PAUSED: 1, COMPLETED: 2, REMOVED: 3 };
    return entries
      .map((e) => {
        const i = waiting.indexOf(e);
        const at = i < 0 ? null : starts[i];
        return {
          id: e.id,
          number: e.number,
          status: e.status,
          customer: e.customer,
          staff: e.staff,
          notes: e.notes,
          createdAt: e.createdAt,
          appointment: e.appointment,
          lastReason: e.events[0] ? { type: e.events[0].type, reason: e.events[0].reason } : null,
          services: e.serviceIds.map((id) => ({ id, name: services.find((s) => s.id === id)?.name ?? '', nameUr: services.find((s) => s.id === id)?.nameUr ?? null })),
          ahead: i < 0 ? null : i,
          estimatedStart: at ? new Date(at) : null,
        };
      })
      .sort((a, c) => rank[a.status] - rank[c.status]);
  }

  async add(b: Business, input: z.output<typeof QueueAddInput>, actor: Actor): Promise<QueueEntry> {
    const date = utcDate(this.today(b));
    return this.db.tenant(b.id, async (tx) => {
      const parts = await this.scheduler.parts(tx, b.id, input.services);
      const named = [...new Set(input.services.map((s) => s.staffId ?? null))];
      // While waiting, one person or anyone. Different people per service is a booking.
      if (named.length > 1) throw new AppError(400, 'VALIDATION', { fields: [{ path: 'services', rule: 'one_person' }] });
      const staffId = named[0]!;
      if (staffId) {
        const able = await tx.staffProfile.findFirst({ where: { id: staffId, businessId: b.id, active: true }, include: { services: true } });
        if (!able) throw notFound('staff');
        if (!parts.every((p) => able.services.some((x) => x.serviceId === p.serviceId))) throw new AppError(409, 'STAFF_CANNOT_DO_SERVICE');
      }
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, businessId: b.id } });
      if (!customer) throw notFound('customer');
      const branch = await tx.branch.findFirstOrThrow({ where: { businessId: b.id }, orderBy: { createdAt: 'asc' } });
      // One at a time per branch, so numbers have no gaps or repeats.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`queue:${branch.id}`}, 0))`;
      const mine = await tx.queueEntry.count({ where: { businessId: b.id, date, customerId: customer.id, status: { in: ['WAITING', 'PAUSED', 'IN_SERVICE'] } } });
      if (mine) throw new AppError(409, 'ALREADY_IN_QUEUE');
      const last = await tx.queueEntry.aggregate({ where: { businessId: b.id, branchId: branch.id, date }, _max: { number: true, position: true } });
      const entry = await tx.queueEntry.create({
        data: {
          businessId: b.id,
          branchId: branch.id,
          date,
          number: (last._max.number ?? 0) + 1,
          position: (last._max.position ?? 0) + 1,
          customerId: customer.id,
          staffId,
          serviceIds: parts.map((p) => p.serviceId),
          notes: input.notes,
        },
      });
      await this.event(tx, entry, 'added', actor);
      return entry;
    });
  }

  /** `self` limits a staff member to entries they may take, done by themselves. */
  async act(b: Business, id: string, input: z.output<typeof QueueActionInput>, actor: Actor, self?: string): Promise<void> {
    if (input.action === 'start') return this.start(b, id, self ?? input.staffId ?? null, actor, self);
    await this.db.tenant(b.id, async (tx) => {
      const e = await this.find(tx, b, id);
      if (!(OPEN as readonly string[]).includes(e.status)) throw new AppError(409, 'CHANGED_ELSEWHERE');
      const data: { status?: 'PAUSED' | 'WAITING' | 'REMOVED'; staffId?: string | null; position?: number } = {};
      if (input.action === 'pause') data.status = 'PAUSED';
      if (input.action === 'resume') data.status = 'WAITING';
      if (input.action === 'remove') data.status = 'REMOVED';
      if (input.action === 'assign') {
        if (input.staffId) {
          const able = await tx.staffProfile.findFirst({ where: { id: input.staffId, businessId: b.id, active: true }, include: { services: true } });
          if (!able) throw notFound('staff');
          if (!e.serviceIds.every((s) => able.services.some((x) => x.serviceId === s))) throw new AppError(409, 'STAFF_CANNOT_DO_SERVICE');
        }
        data.staffId = input.staffId;
      }
      if (input.action === 'first') {
        const front = await tx.queueEntry.aggregate({ where: { businessId: b.id, branchId: e.branchId, date: e.date }, _min: { position: true } });
        data.position = (front._min.position ?? 0) - 1;
      }
      const r = await tx.queueEntry.updateMany({ where: { id, businessId: b.id, status: e.status }, data });
      if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
      await this.event(tx, e, input.action, actor, 'reason' in input ? input.reason : undefined);
    });
  }

  /** Turns the entry into an appointment that starts now. Both commit together or neither does. */
  private async start(b: Business, id: string, chosen: string | null, actor: Actor, self?: string): Promise<void> {
    const e = await this.db.tenant(b.id, (tx) => this.find(tx, b, id));
    if (self && e.staffId && e.staffId !== self) throw new AppError(403, 'FORBIDDEN');
    if (!(OPEN as readonly string[]).includes(e.status)) throw new AppError(409, 'CHANGED_ELSEWHERE');
    const staffId = chosen ?? e.staffId;
    try {
      await this.appointments.book(b, {
        services: e.serviceIds.map((serviceId) => ({ serviceId, staffId })),
        startsAt: new Date(Math.floor(this.clock.now().getTime() / 60_000) * 60_000),
        source: 'WALK_IN',
        status: 'IN_PROGRESS',
        notes: e.notes,
        actor,
        customer: async () => e.customerId,
        then: async (tx, a) => {
          const r = await tx.queueEntry.updateMany({ where: { id, businessId: b.id, status: { in: [...OPEN] } }, data: { status: 'IN_SERVICE', appointmentId: a.id, staffId } });
          if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
          await this.event(tx, e, 'started', actor);
        },
      });
    } catch (err) {
      throw err instanceof AppError && err.code === 'SLOT_TAKEN' ? new AppError(409, 'NOBODY_FREE') : err;
    }
  }

  private async find(tx: Tx, b: Business, id: string): Promise<QueueEntry> {
    const e = await tx.queueEntry.findFirst({ where: { id, businessId: b.id } });
    if (!e) throw notFound('queue entry');
    return e;
  }

  private async event(tx: Tx, e: QueueEntry, type: string, actor: Actor, reason?: string) {
    await tx.queueEvent.create({ data: { businessId: e.businessId, entryId: e.id, type, reason, actorId: actor.id, actorName: actor.name } });
  }
}
