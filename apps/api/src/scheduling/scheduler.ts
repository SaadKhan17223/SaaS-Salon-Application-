import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { ACTIVE_STATUSES } from '@salon/contracts';
import type { Business, Service } from '@salon/database';
import type { Tx } from '../common/db';
import { notFound } from '../common/errors';
import { fits, slots, workWindows, type Span } from './availability';

export interface StaffDay {
  staffId: string;
  name: string;
  work: Span[];
  busy: Span[];
}
export interface Slot {
  startsAt: string;
  staffIds: string[];
}

@Injectable()
export class Scheduler {
  /** Everyone who can perform the service, with their working time and bookings for one local date. */
  async day(tx: Tx, businessId: string, serviceId: string, date: string, o: { staffId?: string | null; ignoreAppointmentId?: string } = {}): Promise<StaffDay[]> {
    const staff = await tx.staffProfile.findMany({
      where: { businessId, active: true, services: { some: { serviceId } }, ...(o.staffId ? { id: o.staffId } : {}) },
      include: { shifts: true, breaks: true, branch: { include: { hours: true, holidays: { where: { date: new Date(`${date}T00:00:00Z`) } } } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!staff.length) return [];

    // Wide enough for any timezone and for bookings that cross midnight.
    const noon = Date.parse(`${date}T12:00:00Z`);
    const from = new Date(noon - 36 * 3_600_000);
    const to = new Date(noon + 36 * 3_600_000);
    const staffId = { in: staff.map((s) => s.id) };
    const booked = await tx.appointment.findMany({
      where: { businessId, staffId, status: { in: ACTIVE_STATUSES }, startsAt: { lt: to }, blockedUntil: { gt: from }, id: { not: o.ignoreAppointmentId } },
      select: { staffId: true, startsAt: true, blockedUntil: true },
    });
    const leaves = await tx.staffLeave.findMany({ where: { businessId, staffId, startsAt: { lt: to }, endsAt: { gt: from } } });

    return staff.map((s) => ({
      staffId: s.id,
      name: s.name,
      work: workWindows({
        date,
        timezone: s.branch.timezone,
        closed: s.branch.holidays.length > 0,
        hours: s.branch.hours,
        shifts: s.shifts,
        breaks: s.breaks,
        leaves: leaves.filter((l) => l.staffId === s.id).map((l) => ({ start: l.startsAt.getTime(), end: l.endsAt.getTime() })),
      }),
      busy: booked.filter((b) => b.staffId === s.id).map((b) => ({ start: b.startsAt.getTime(), end: b.blockedUntil.getTime() })),
    }));
  }

  async slots(
    tx: Tx,
    business: Business,
    q: { serviceId: string; staffId?: string; date: string; ignoreAppointmentId?: string },
    limits: { notBefore: Date; notAfter?: Date },
  ): Promise<Slot[]> {
    const service = await this.service(tx, business.id, q.serviceId);
    const days = await this.day(tx, business.id, q.serviceId, q.date, q);
    const byTime = new Map<number, string[]>();
    for (const d of days) {
      const found = slots(d.work, d.busy, {
        durationMin: service.durationMin,
        bufferMin: service.bufferMin,
        stepMin: business.slotStepMin,
        notBefore: limits.notBefore.getTime(),
        notAfter: limits.notAfter?.getTime() ?? Infinity,
      });
      for (const t of found) byTime.set(t, [...(byTime.get(t) ?? []), d.staffId]);
    }
    return [...byTime].sort(([a], [b]) => a - b).map(([t, staffIds]) => ({ startsAt: new Date(t).toISOString(), staffIds }));
  }

  /** Staff who can take this exact time, least busy that day first. */
  async candidates(tx: Tx, businessId: string, timezone: string, q: { serviceId: string; staffId?: string | null; startsAt: Date; durationMin: number; bufferMin: number; ignoreAppointmentId?: string }): Promise<string[]> {
    const date = DateTime.fromJSDate(q.startsAt, { zone: timezone }).toISODate()!;
    const days = await this.day(tx, businessId, q.serviceId, date, q);
    return days
      .filter((d) => fits(q.startsAt.getTime(), q.durationMin, q.bufferMin, d.work, d.busy))
      .sort((a, b) => a.busy.length - b.busy.length)
      .map((d) => d.staffId);
  }

  async service(tx: Tx, businessId: string, id: string): Promise<Service> {
    const s = await tx.service.findFirst({ where: { id, businessId, active: true } });
    if (!s) throw notFound('service');
    return s;
  }
}
