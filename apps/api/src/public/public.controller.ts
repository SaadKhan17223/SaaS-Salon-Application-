import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import { AvailabilityQuery, MoveAvailabilityQuery, normalizePhone, PublicBookingInput, PublicCancelInput, PublicRescheduleInput } from '@salon/contracts';
import type { Business } from '@salon/database';
import { AppointmentsService, type Booked } from '../appointments/appointments.service';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { Doc, Public, zod } from '../common/http';
import { BookingLinks, Clock } from '../common/support';
import { messages } from '../identity/mail-text';
import { Notifier, Outbox } from '../notifications/notifications';
import { Scheduler } from '../scheduling/scheduler';
import { Entitlements } from '../tenancy/entitlements';

const GUEST = { kind: 'CUSTOMER' as const };
const strict = Throttle({ default: { limit: 10, ttl: 60_000 } });

@ApiTags('Public booking')
@Public()
@Controller('public')
export class PublicController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly links: BookingLinks,
    private readonly entitlements: Entitlements,
    private readonly scheduler: Scheduler,
    private readonly appointments: AppointmentsService,
    private readonly notifier: Notifier,
    private readonly outbox: Outbox,
  ) {}

  /** A salon whose trial has ended cannot take bookings, even from a saved page. */
  private async open(slug: string): Promise<Business> {
    const business = await this.db.business.findUnique({ where: { slug } });
    if (!business || business.status === 'DRAFT') throw notFound('salon');
    if (!this.entitlements.works(await this.entitlements.access(business))) throw new AppError(409, 'BOOKING_CLOSED');
    return business;
  }

  private limits(b: Business) {
    const now = this.clock.now().getTime();
    return { notBefore: new Date(now + b.minLeadMin * 60_000), notAfter: new Date(now + b.maxAdvanceDays * 86_400_000) };
  }
  private assertBookable(b: Business, startsAt: Date) {
    const l = this.limits(b);
    if (startsAt < l.notBefore) throw new AppError(409, 'SLOT_TOO_SOON');
    if (startsAt > l.notAfter) throw new AppError(409, 'SLOT_TOO_FAR');
  }

  @Get('salons/:slug') @Doc('Salon profile, bookable services and staff')
  async salon(@Param('slug') slug: string) {
    const b = await this.open(slug);
    const where = { businessId: b.id, active: true };
    return this.db.tenant(b.id, async (tx) => {
      const branch = await tx.branch.findFirstOrThrow({ where: { businessId: b.id }, orderBy: { createdAt: 'asc' }, include: { hours: { select: { weekday: true, startMin: true, endMin: true } } } });
      const services = await tx.service.findMany({
        where: { ...where, visible: true, staff: { some: { staff: { active: true } } } },
        select: { id: true, name: true, nameUr: true, description: true, durationMin: true, priceMinor: true, currency: true, category: { select: { name: true, nameUr: true } } },
        orderBy: { name: 'asc' },
      });
      const staff = await tx.staffProfile.findMany({ where, select: { id: true, name: true, title: true, services: { select: { serviceId: true } } }, orderBy: { createdAt: 'asc' } });
      return {
        name: b.name,
        type: b.type,
        locale: b.locale,
        timezone: b.timezone,
        country: b.country,
        phone: b.phone,
        maxAdvanceDays: b.maxAdvanceDays,
        cancelWindowMin: b.cancelWindowMin,
        autoConfirm: b.autoConfirm,
        branch: { name: branch.name, address: branch.address, city: branch.city, hours: branch.hours },
        services,
        staff: staff.map(({ services: s, ...x }) => ({ ...x, serviceIds: s.map((y) => y.serviceId) })),
      };
    });
  }

  @Get('salons/:slug/availability') @Doc('Free times for a service on a date')
  async availability(@Param('slug') slug: string, @Query(zod(AvailabilityQuery)) q: z.output<typeof AvailabilityQuery>) {
    const b = await this.open(slug);
    return this.db.tenant(b.id, async (tx) => this.scheduler.slots(tx, b, await this.scheduler.parts(tx, b.id, q.services), q.date, this.limits(b)));
  }

  @strict @Post('salons/:slug/bookings') @Doc('Book as a guest. Requires Idempotency-Key', PublicBookingInput)
  async book(@Param('slug') slug: string, @Body(zod(PublicBookingInput)) input: z.output<typeof PublicBookingInput>, @Headers('idempotency-key') key?: string) {
    if (!key || key.length > 100) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const b = await this.open(slug);
    const phone = normalizePhone(input.phone, b.country);
    if (!phone) throw new AppError(400, 'PHONE_INVALID');
    const startsAt = new Date(input.startsAt);
    this.assertBookable(b, startsAt);
    await this.entitlements.assertRoom(b, await this.entitlements.access(b), 'bookings').catch(() => {
      throw new AppError(409, 'BOOKING_CLOSED'); // The plan is the salon's business, not the customer's.
    });
    const a = await this.appointments.book(b, {
      ...input,
      startsAt,
      source: 'ONLINE',
      status: b.autoConfirm ? 'CONFIRMED' : 'PENDING_CONFIRMATION',
      actor: { ...GUEST, name: input.name },
      customer: async (tx) => {
        const id = await this.guest(tx, b.id, { name: input.name, phone, email: input.email ?? null });
        if (input.email && input.emailReminder) await tx.customerConsent.create({ data: { businessId: b.id, customerId: id, channel: 'EMAIL', granted: true, source: 'online_booking' } });
        return id;
      },
      then: async (tx, made) => {
        const lines = await tx.appointmentService.findMany({ where: { businessId: b.id, appointmentId: made.id }, orderBy: { position: 'asc' } });
        const data = { appointmentId: made.id, at: made.startsAt.toISOString(), name: input.name };
        await this.notifier.notify(tx, b.id, 'booking.created', data, { front: true });
        await this.notifier.notify(tx, b.id, 'staff.assigned', data, { staffIds: lines.map((l) => l.staffId) });
        if (!input.email) return;
        const mail = messages(b.locale).booked({ salon: b.name, at: made.startsAt, zone: b.timezone, services: lines.map((l) => l.serviceName), link: `${process.env.WEB_ORIGIN}/booking#${this.links.create(b.id, made.id)}` }, made.status === 'PENDING_CONFIRMATION');
        await this.outbox.add(tx, { dedupeKey: `booked:${made.id}`, to: input.email, ...mail });
      },
      idempotency: { key: `guest:${key}`, body: input },
    });
    if (input.email) await this.outbox.kick();
    return { reference: a.reference, status: a.status, token: this.links.create(b.id, a.id) };
  }

  /** Reuses the profile with this phone. The response never says whether one existed. */
  private async guest(tx: Tx, businessId: string, c: { name: string; phone: string; email: string | null }): Promise<string> {
    // Serializes two first-time bookings from the same number, so only one profile is created.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${businessId}:${c.phone}`}, 0))`;
    const found = await tx.customer.findFirst({ where: { businessId, phone: c.phone }, orderBy: { createdAt: 'asc' } });
    return (found ?? (await tx.customer.create({ data: { ...c, businessId } }))).id;
  }

  private async byToken(token: string) {
    const ids = this.links.verify(token);
    if (!ids) throw notFound('booking');
    const business = await this.db.business.findUniqueOrThrow({ where: { id: ids.businessId } });
    return { business, id: ids.appointmentId };
  }

  @Get('bookings/:token') @Doc('View a booking from its private link')
  async booking(@Param('token') token: string) {
    const { business: b, id } = await this.byToken(token);
    return this.db.tenant(b.id, async (tx) => {
      const a = await this.appointments.find(tx, b.id, id);
      const staff = await tx.staffProfile.findMany({ where: { businessId: b.id, id: { in: a.services.map((s) => s.staffId) } }, select: { id: true, name: true } });
      return {
        reference: a.reference,
        status: a.status,
        services: a.services.map((s) => ({ name: s.serviceName, startsAt: s.startsAt, staffName: staff.find((p) => p.id === s.staffId)?.name ?? '' })),
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        priceMinor: a.priceMinor,
        currency: a.currency,
        canChange: this.appointments.guestCanChange(b, a),
        salon: { name: b.name, slug: b.slug, phone: b.phone, timezone: b.timezone, cancelWindowMin: b.cancelWindowMin, maxAdvanceDays: b.maxAdvanceDays },
      };
    });
  }

  @Get('bookings/:token/availability') @Doc('Times this booking could move to, with the same staff')
  async moveAvailability(@Param('token') token: string, @Query(zod(MoveAvailabilityQuery.pick({ date: true }))) q: { date: string }) {
    const { business, id } = await this.byToken(token);
    const b = await this.open(business.slug);
    return this.db.tenant(b.id, async (tx) => {
      const a = await this.appointments.find(tx, b.id, id);
      return this.scheduler.slots(tx, b, this.appointments.movable(a), q.date, { ...this.limits(b), ignoreAppointmentId: a.id });
    });
  }

  // Cancelling works after a trial ends: a guest must never be stuck with a booking.
  @strict @Post('bookings/:token/cancel') @HttpCode(204) @Doc('Cancel within the salon policy', PublicCancelInput)
  async cancel(@Param('token') token: string, @Body(zod(PublicCancelInput)) input: z.output<typeof PublicCancelInput>) {
    const { business: b, id } = await this.byToken(token);
    await this.db.tenant(b.id, async (tx) => {
      const a = await this.appointments.find(tx, b.id, id);
      if (!this.appointments.guestCanChange(b, a)) throw new AppError(409, 'CHANGE_WINDOW_CLOSED');
      await this.appointments.setStatus(tx, a, 'CANCELLED', GUEST, input.reason);
      await this.changed(tx, b.id, a, 'booking.cancelled', a.startsAt);
    });
  }

  @strict @Post('bookings/:token/reschedule') @HttpCode(204) @Doc('Move within the salon policy', PublicRescheduleInput)
  async reschedule(@Param('token') token: string, @Body(zod(PublicRescheduleInput)) input: z.output<typeof PublicRescheduleInput>) {
    const { business, id } = await this.byToken(token);
    const b = await this.open(business.slug);
    const startsAt = new Date(input.startsAt);
    this.assertBookable(b, startsAt);
    await this.db.tenant(b.id, async (tx) => {
      const a = await this.appointments.find(tx, b.id, id);
      if (!this.appointments.guestCanChange(b, a)) throw new AppError(409, 'CHANGE_WINDOW_CLOSED');
      await this.appointments.reschedule(tx, b, a, { startsAt }, GUEST);
      await this.changed(tx, b.id, a, 'booking.moved', startsAt);
    });
  }

  private async changed(tx: Tx, businessId: string, a: Booked, type: 'booking.cancelled' | 'booking.moved', at: Date) {
    const c = await tx.customer.findUniqueOrThrow({ where: { id: a.customerId }, select: { name: true } });
    const data = { appointmentId: a.id, at: at.toISOString(), name: c.name };
    await this.notifier.notify(tx, businessId, type, data, { front: true });
    await this.notifier.notify(tx, businessId, type, data, { staffIds: a.services.map((s) => s.staffId) });
  }
}
