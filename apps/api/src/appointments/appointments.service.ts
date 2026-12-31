import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { canReschedule, canTransition, type AppointmentStatus, type ChosenService } from '@salon/contracts';
import { Prisma, type ActorKind, type Appointment, type AppointmentService, type AppointmentSource, type Business } from '@salon/database';
import { Db, type Tx } from '../common/db';
import { AppError, isBusy, isOverlap, notFound } from '../common/errors';
import { Clock, sha256 } from '../common/support';
import { PaymentsService } from '../payments/payments.service';
import type { Part, Placed } from '../scheduling/availability';
import { Scheduler } from '../scheduling/scheduler';

export interface Actor {
  kind: ActorKind;
  id?: string;
  name?: string;
}
export interface BookRequest {
  services: ChosenService[];
  startsAt: Date;
  notes?: string | null;
  source: AppointmentSource;
  status: AppointmentStatus;
  actor: Actor;
  /** Resolved inside the booking transaction, so a failed booking leaves no stray customer. */
  customer: (tx: Tx) => Promise<string>;
  /** Runs in the same transaction once the appointment exists. */
  then?: (tx: Tx, appointment: Appointment) => Promise<void>;
  idempotency?: { key: string; body: unknown };
}

export type Booked = Appointment & { services: AppointmentService[] };

const WITH_SERVICES = { services: { orderBy: { position: 'asc' } } } as const;
const span = (p: Placed) => ({ staffId: p.staffId, startsAt: new Date(p.start), endsAt: new Date(p.end), blockedUntil: new Date(p.blocked) });

const ATTEMPTS = 4;
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newReference = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly scheduler: Scheduler,
    private readonly payments: PaymentsService,
  ) {}

  /**
   * Two layers stop double booking. The availability check gives a clear answer; the exclusion
   * constraint settles races. Losing a race rolls back every service and retries, which
   * picks other staff when the customer accepted anyone, or reports the slot as taken.
   */
  async book(business: Business, req: BookRequest): Promise<Appointment> {
    const hash = req.idempotency ? sha256(JSON.stringify(req.idempotency.body)) : null;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.tenant(business.id, async (tx) => {
          if (req.idempotency) {
            const done = await tx.appointment.findFirst({ where: { businessId: business.id, idempotencyKey: req.idempotency.key } });
            if (done && done.idempotencyHash !== hash) throw new AppError(409, 'IDEMPOTENCY_MISMATCH');
            if (done) return done;
          }
          await this.takeTurn(tx, business.id);
          const parts = await this.scheduler.parts(tx, business.id, req.services);
          const placed = await this.scheduler.place(tx, business, parts, req.startsAt);
          if (!placed) throw new AppError(409, 'SLOT_TAKEN');
          const { branchId } = await tx.staffProfile.findUniqueOrThrow({ where: { id: placed[0]!.staffId } });
          const appt = await tx.appointment.create({
            data: {
              businessId: business.id,
              branchId,
              customerId: await req.customer(tx),
              reference: newReference(),
              source: req.source,
              status: req.status,
              startsAt: req.startsAt,
              endsAt: new Date(placed.at(-1)!.end),
              priceMinor: parts.reduce((sum, p) => sum + p.service.priceMinor, 0),
              currency: business.currency,
              notes: req.notes,
              createdAt: this.clock.now(),
              idempotencyKey: req.idempotency?.key,
              idempotencyHash: hash,
            },
          });
          await tx.appointmentService.createMany({
            data: parts.map(({ service }, position) => ({
              businessId: business.id,
              appointmentId: appt.id,
              position,
              serviceId: service.id,
              serviceName: service.name,
              priceMinor: service.priceMinor,
              bufferMin: service.bufferMin,
              ...span(placed[position]!),
            })),
          });
          await this.event(tx, appt, 'created', req.actor, { to: appt.status });
          await req.then?.(tx, appt);
          return appt;
        });
      } catch (e) {
        if ((!isOverlap(e) && !isUnique(e) && !isBusy(e)) || attempt === ATTEMPTS) throw e;
      }
    }
  }

  /**
   * Bookings of one salon go one at a time, for the few milliseconds each takes. Without this, a rush
   * for the same slot makes transactions block each other until the database stops one, a second each.
   * The no-overlap constraint is still what guarantees that nobody is booked twice.
   */
  private takeTurn(tx: Tx, businessId: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`book:${businessId}`}, 0))`;
  }

  async find(tx: Tx, businessId: string, id: string): Promise<Booked> {
    const a = await tx.appointment.findFirst({ where: { id, businessId }, include: WITH_SERVICES });
    if (!a) throw notFound('appointment');
    return a;
  }

  async setStatus(tx: Tx, a: Booked, to: AppointmentStatus, actor: Actor, reason?: string | null): Promise<void> {
    if (!canTransition(a.status, to)) throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: a.status, to });
    // The status in the filter makes this safe when two people act at once.
    const r = await tx.appointment.updateMany({ where: { id: a.id, businessId: a.businessId, status: a.status }, data: { status: to } });
    if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
    await this.event(tx, a, 'status', actor, { from: a.status, to, reason });
    if (to === 'COMPLETED') await this.payments.settle(tx, a.businessId, a.id);
    if (to === 'COMPLETED' || to === 'CANCELLED') {
      await tx.queueEntry.updateMany({ where: { businessId: a.businessId, appointmentId: a.id }, data: { status: to === 'COMPLETED' ? 'COMPLETED' : 'REMOVED' } });
    }
  }

  /** The booked services as they were sold, so catalogue edits do not change how long a move needs. */
  movable(a: Booked, staff?: (string | null)[]): Part[] {
    if (staff && staff.length !== a.services.length) throw new AppError(400, 'VALIDATION', { fields: [{ path: 'staff', rule: 'one_per_service' }] });
    return a.services.map((s, i) => ({
      serviceId: s.serviceId,
      staffId: staff ? staff[i] : s.staffId,
      durationMin: (s.endsAt.getTime() - s.startsAt.getTime()) / 60_000,
      bufferMin: s.bufferMin,
    }));
  }

  async reschedule(tx: Tx, business: Business, a: Booked, to: { startsAt: Date; staff?: (string | null)[] }, actor: Actor, reason?: string | null): Promise<void> {
    if (!canReschedule(a.status)) throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: a.status });
    await this.takeTurn(tx, business.id);
    const placed = await this.scheduler.place(tx, business, this.movable(a, to.staff), to.startsAt, a.id);
    if (!placed) throw new AppError(409, 'SLOT_TAKEN');
    const r = await tx.appointment.updateMany({
      where: { id: a.id, businessId: a.businessId, status: a.status, startsAt: a.startsAt },
      data: { startsAt: to.startsAt, endsAt: new Date(placed.at(-1)!.end) },
    });
    if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
    // Halfway through, this appointment's own services may overlap each other. Check once all have moved.
    await tx.$executeRaw`SET CONSTRAINTS appointments_no_overlap DEFERRED`;
    for (const [i, s] of a.services.entries()) await tx.appointmentService.update({ where: { id: s.id }, data: span(placed[i]!) });
    await tx.$executeRaw`SET CONSTRAINTS appointments_no_overlap IMMEDIATE`;
    await this.event(tx, a, 'rescheduled', actor, {
      reason,
      data: {
        from: { startsAt: a.startsAt, staffIds: a.services.map((s) => s.staffId) },
        to: { startsAt: to.startsAt, staffIds: placed.map((p) => p.staffId) },
      },
    });
  }

  /** Guests may change a booking until the salon's cancellation window begins. */
  guestCanChange(business: Business, a: Appointment): boolean {
    return canReschedule(a.status) && a.startsAt.getTime() - this.clock.now().getTime() >= business.cancelWindowMin * 60_000;
  }

  private async event(tx: Tx, a: Appointment, type: string, actor: Actor, e: { from?: AppointmentStatus; to?: AppointmentStatus; reason?: string | null; data?: unknown }) {
    await tx.appointmentEvent.create({
      data: {
        businessId: a.businessId,
        appointmentId: a.id,
        type,
        fromStatus: e.from,
        toStatus: e.to,
        reason: e.reason,
        data: e.data as Prisma.InputJsonValue | undefined,
        actorKind: actor.kind,
        actorId: actor.id,
        actorName: actor.name,
      },
    });
  }
}
