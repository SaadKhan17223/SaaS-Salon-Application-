import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import type { ChosenService } from '@salon/contracts';
import type { Business, Service } from '@salon/database';
import type { Tx } from '../common/db';
import { notFound } from '../common/errors';
import { place, slots, workWindows, type Part, type Person, type Placed } from './availability';

export interface Slot {
  startsAt: string;
  /** Who would do each service, in order. A suggestion: the final choice is made when booking. */
  staffIds: string[];
}
export type ChosenPart = Part & { service: Service };

@Injectable()
export class Scheduler {
  /** Everyone who offers any of the services, with their working time and bookings for one local date, least busy first. */
  async people(tx: Tx, businessId: string, parts: Pick<Part, 'serviceId'>[], date: string, ignoreAppointmentId?: string): Promise<Person[]> {
    const staff = await tx.staffProfile.findMany({
      where: { businessId, active: true, services: { some: { serviceId: { in: parts.map((p) => p.serviceId) } } } },
      include: {
        services: { select: { serviceId: true } },
        shifts: true,
        breaks: true,
        branch: { include: { hours: true, holidays: { where: { date: new Date(`${date}T00:00:00Z`) } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!staff.length) return [];

    // Wide enough for any timezone and for bookings that cross midnight.
    const noon = Date.parse(`${date}T12:00:00Z`);
    const from = new Date(noon - 36 * 3_600_000);
    const to = new Date(noon + 36 * 3_600_000);
    const staffId = { in: staff.map((s) => s.id) };
    const booked = await tx.appointmentService.findMany({
      where: { businessId, staffId, active: true, startsAt: { lt: to }, blockedUntil: { gt: from }, appointmentId: { not: ignoreAppointmentId } },
      select: { staffId: true, startsAt: true, blockedUntil: true },
    });
    const leaves = await tx.staffLeave.findMany({ where: { businessId, staffId, startsAt: { lt: to }, endsAt: { gt: from } } });

    return staff
      .map((s) => ({
        staffId: s.id,
        offers: new Set(s.services.map((x) => x.serviceId)),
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
      }))
      .sort((a, b) => a.busy.length - b.busy.length);
  }

  async slots(tx: Tx, business: Business, parts: Part[], date: string, o: { notBefore: Date; notAfter?: Date; ignoreAppointmentId?: string }): Promise<Slot[]> {
    const people = await this.people(tx, business.id, parts, date, o.ignoreAppointmentId);
    return slots(parts, people, { stepMin: business.slotStepMin, notBefore: o.notBefore.getTime(), notAfter: o.notAfter?.getTime() ?? Infinity }).map((s) => ({
      startsAt: new Date(s.start).toISOString(),
      staffIds: s.placed.map((p) => p.staffId),
    }));
  }

  /** Staff and times for every service at this exact start, or null when they do not fit. */
  async place(tx: Tx, business: Business, parts: Part[], startsAt: Date, ignoreAppointmentId?: string): Promise<Placed[] | null> {
    const date = DateTime.fromJSDate(startsAt, { zone: business.timezone }).toISODate()!;
    return place(startsAt.getTime(), parts, await this.people(tx, business.id, parts, date, ignoreAppointmentId));
  }

  /** Loads the chosen services, keeping the order they were chosen in. */
  async parts(tx: Tx, businessId: string, chosen: ChosenService[]): Promise<ChosenPart[]> {
    const found = await tx.service.findMany({ where: { businessId, active: true, id: { in: chosen.map((c) => c.serviceId) } } });
    return chosen.map((c) => {
      const service = found.find((s) => s.id === c.serviceId);
      if (!service) throw notFound('service');
      return { ...c, service, durationMin: service.durationMin, bufferMin: service.bufferMin };
    });
  }
}
