import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { canReschedule, canTransition, type AppointmentStatus } from '@salon/contracts';
import { Prisma, type ActorKind, type Appointment, type AppointmentSource, type Business } from '@salon/database';
import { Db, type Tx } from '../common/db';
import { AppError, isOverlap, notFound } from '../common/errors';
import { Clock, sha256 } from '../common/support';
import { Scheduler } from '../scheduling/scheduler';

export interface Actor {
  kind: ActorKind;
  id?: string;
  name?: string;
}
export interface BookRequest {
  serviceId: string;
  staffId?: string | null;
  startsAt: Date;
  notes?: string | null;
  source: AppointmentSource;
  status: AppointmentStatus;
  actor: Actor;
  /** Resolved inside the booking transaction, so a failed booking leaves no stray customer. */
  customer: (tx: Tx) => Promise<string>;
  idempotency?: { key: string; body: unknown };
}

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
  ) {}

  /**
   * Two layers stop double booking. The availability check gives a clear answer; the exclusion
   * constraint settles races. Losing a race rolls back and retries, which picks another staff
   * member when the customer accepted anyone, or reports the slot as taken.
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
          const service = await this.scheduler.service(tx, business.id, req.serviceId);
          const [staffId] = await this.scheduler.candidates(tx, business.id, business.timezone, { ...service, ...req, serviceId: service.id });
          if (!staffId) throw new AppError(409, 'SLOT_TAKEN');
          const staff = await tx.staffProfile.findUniqueOrThrow({ where: { id: staffId } });
          const endsAt = new Date(req.startsAt.getTime() + service.durationMin * 60_000);
          const appt = await tx.appointment.create({
            data: {
              businessId: business.id,
              branchId: staff.branchId,
              customerId: await req.customer(tx),
              staffId,
              serviceId: service.id,
              reference: newReference(),
              source: req.source,
              status: req.status,
              startsAt: req.startsAt,
              endsAt,
              blockedUntil: new Date(endsAt.getTime() + service.bufferMin * 60_000),
              serviceName: service.name,
              priceMinor: service.priceMinor,
              currency: service.currency,
              notes: req.notes,
              idempotencyKey: req.idempotency?.key,
              idempotencyHash: hash,
            },
          });
          await this.event(tx, appt, 'created', req.actor, { to: appt.status });
          return appt;
        });
      } catch (e) {
        if ((!isOverlap(e) && !isUnique(e)) || attempt === ATTEMPTS) throw e;
      }
    }
  }

  async find(tx: Tx, businessId: string, id: string): Promise<Appointment> {
    const a = await tx.appointment.findFirst({ where: { id, businessId } });
    if (!a) throw notFound('appointment');
    return a;
  }

  async setStatus(tx: Tx, a: Appointment, to: AppointmentStatus, actor: Actor, reason?: string | null): Promise<void> {
    if (!canTransition(a.status, to)) throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: a.status, to });
    // The status in the filter makes this safe when two people act at once.
    const r = await tx.appointment.updateMany({ where: { id: a.id, businessId: a.businessId, status: a.status }, data: { status: to } });
    if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
    await this.event(tx, a, 'status', actor, { from: a.status, to, reason });
  }

  async reschedule(tx: Tx, business: Business, a: Appointment, to: { startsAt: Date; staffId?: string | null }, actor: Actor, reason?: string | null): Promise<void> {
    if (!canReschedule(a.status)) throw new AppError(409, 'STATUS_NOT_ALLOWED', { from: a.status });
    const durationMin = (a.endsAt.getTime() - a.startsAt.getTime()) / 60_000;
    const bufferMin = (a.blockedUntil.getTime() - a.endsAt.getTime()) / 60_000;
    const [staffId] = await this.scheduler.candidates(tx, business.id, business.timezone, {
      serviceId: a.serviceId,
      staffId: to.staffId ?? a.staffId,
      startsAt: to.startsAt,
      durationMin,
      bufferMin,
      ignoreAppointmentId: a.id,
    });
    if (!staffId) throw new AppError(409, 'SLOT_TAKEN');
    const endsAt = new Date(to.startsAt.getTime() + durationMin * 60_000);
    const r = await tx.appointment.updateMany({
      where: { id: a.id, businessId: a.businessId, status: a.status, startsAt: a.startsAt },
      data: { staffId, startsAt: to.startsAt, endsAt, blockedUntil: new Date(endsAt.getTime() + bufferMin * 60_000) },
    });
    if (!r.count) throw new AppError(409, 'CHANGED_ELSEWHERE');
    await this.event(tx, a, 'rescheduled', actor, {
      reason,
      data: { from: { startsAt: a.startsAt, staffId: a.staffId }, to: { startsAt: to.startsAt, staffId } },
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
