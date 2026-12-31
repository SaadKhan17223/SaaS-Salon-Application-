import { describe, expect, it } from 'vitest';
import { canTransition, formatMoney, normalizePhone, parseMoney, permissionsFor } from '@salon/contracts';
import { fits, place, slots, workWindows, type DayInput, type Part, type Person } from '../src/scheduling/availability';

const every = (startMin: number, endMin: number) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMin, endMin }));
const day = (o: Partial<DayInput> = {}): DayInput => ({
  date: '2027-01-11', timezone: 'Asia/Karachi', closed: false, hours: every(540, 1020), shifts: every(540, 1020), breaks: [], leaves: [], ...o,
});
const ms = (iso: string) => Date.parse(iso);
const part = (serviceId: string, durationMin: number, bufferMin = 0, staffId?: string): Part => ({ serviceId, durationMin, bufferMin, staffId });
const person = (staffId: string, offers: string, work: Person['work'], busy: Person['busy'] = []): Person => ({ staffId, offers: new Set(offers), work, busy });
const starts = (d: DayInput, durationMin = 60, stepMin = 60) =>
  slots([part('x', durationMin)], [person('a', 'x', workWindows(d))], { stepMin, notBefore: 0, notAfter: Infinity }).map((t) => new Date(t.start).toISOString().slice(11, 16));

describe('availability', () => {
  it('converts salon wall-clock time to UTC', () => {
    expect(starts(day())).toEqual(['04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00']);
  });
  it('uses the overlap of opening hours and the shift, minus breaks', () => {
    const d = day({ shifts: every(600, 1200), breaks: every(780, 840) });
    expect(starts(d)).toEqual(['05:00', '06:00', '07:00', '09:00', '10:00', '11:00']);
  });
  it('is empty on holidays and days off', () => {
    expect(starts(day({ closed: true }))).toEqual([]);
    expect(starts(day({ shifts: every(540, 1020).filter((s) => s.weekday !== 1) }))).toEqual([]);
  });
  it('removes leave given as exact instants', () => {
    const leaves = [{ start: ms('2027-01-11T04:00:00Z'), end: ms('2027-01-11T09:30:00Z') }];
    expect(starts(day({ leaves }))).toEqual(['09:30', '10:30']);
  });
  it('keeps 09:00 local when the clocks change', () => {
    // London: UTC+0 on 27 March 2027, UTC+1 from 28 March.
    expect(starts(day({ timezone: 'Europe/London', date: '2027-03-27' }))[0]).toBe('09:00');
    expect(starts(day({ timezone: 'Europe/London', date: '2027-03-28' }))[0]).toBe('08:00');
  });
  it('lets a service run across back-to-back shifts', () => {
    const d = day({ hours: every(540, 720), shifts: [...every(540, 630), ...every(630, 720)] });
    expect(starts(d, 120)).toEqual(['04:00', '05:00']);
  });
  it('keeps buffers clear of other bookings but allows them after closing', () => {
    const work = [{ start: 0, end: 120 * 60_000 }];
    const busy = [{ start: 70 * 60_000, end: 100 * 60_000 }];
    expect(fits(0, 60, 10, work, busy)).toBe(true);
    expect(fits(0, 60, 15, work, busy)).toBe(false);
    expect(fits(60 * 60_000, 60, 30, work, [])).toBe(true);
  });
});

describe('several services', () => {
  const M = 60_000;
  const all = [{ start: 0, end: 600 * M }];
  const show = (r: ReturnType<typeof place>) => r?.map((p) => [p.staffId, p.start / M, p.end / M, p.blocked / M]) ?? null;

  it('prefers one person for everything, even if someone else is first in line', () => {
    const people = [person('a', 'x', all), person('b', 'xy', all)];
    expect(show(place(0, [part('x', 30), part('y', 60)], people))).toEqual([['b', 0, 30, 30], ['b', 30, 90, 90]]);
  });
  it('hands over between people when nobody does it all', () => {
    const people = [person('a', 'x', all), person('b', 'y', all)];
    expect(show(place(0, [part('x', 30, 10), part('y', 60, 5)], people))).toEqual([['a', 0, 30, 40], ['b', 30, 90, 95]]);
  });
  it('cleans up once after consecutive services by one person', () => {
    expect(show(place(0, [part('x', 30, 15), part('y', 30, 5)], [person('a', 'xy', all)]))).toEqual([['a', 0, 30, 30], ['a', 30, 60, 75]]);
  });
  it('uses each person only for their part, so a later booking does not block an early service', () => {
    const people = [person('a', 'x', all, [{ start: 30 * M, end: 200 * M }]), person('b', 'xy', [{ start: 30 * M, end: 600 * M }])];
    expect(show(place(0, [part('x', 30), part('y', 60)], people))).toEqual([['a', 0, 30, 30], ['b', 30, 90, 90]]);
    expect(place(0, [part('x', 30, 5), part('y', 60)], people)).toBeNull();
  });
  it('honours a named person and refuses when they cannot', () => {
    const people = [person('a', 'xy', all), person('b', 'y', all)];
    expect(show(place(0, [part('x', 30), part('y', 30, 0, 'b')], people))?.map((r) => r[0])).toEqual(['a', 'b']);
    expect(place(0, [part('x', 30, 0, 'b')], people)).toBeNull();
  });
  it('needs the whole visit to fit before closing', () => {
    const people = [person('a', 'xy', [{ start: 0, end: 120 * M }])];
    const o = { stepMin: 30, notBefore: 0, notAfter: Infinity };
    expect(slots([part('x', 30), part('y', 60)], people, o).map((s) => s.start / M)).toEqual([0, 30]);
  });
  it('stays fast when buffers make every combination fail', () => {
    const people = Array.from({ length: 30 }, (_, i) => person(`p${i}`, 'x', all, [{ start: 80 * M, end: 90 * M }]));
    const began = performance.now();
    expect(place(0, Array.from({ length: 8 }, () => part('x', 10, 5)), people)).toBeNull();
    expect(performance.now() - began).toBeLessThan(200);
  });
});

describe('shared rules', () => {
  it('allows only the specified status changes', () => {
    expect(canTransition('CONFIRMED', 'CHECKED_IN')).toBe(true);
    expect(canTransition('CONFIRMED', 'COMPLETED')).toBe(false);
    expect(canTransition('COMPLETED', 'CONFIRMED')).toBe(false);
  });
  it('parses and formats money without floats', () => {
    expect(parseMoney('1,500', 'PKR')).toBe(150000);
    expect(parseMoney('0.29', 'GBP')).toBe(29);
    expect(parseMoney('1.234', 'KWD')).toBe(1234);
    expect(parseMoney('1.5', 'JPY')).toBeNull();
    expect(formatMoney(2550, 'GBP', 'en')).toBe('£25.50');
    expect(formatMoney(150000, 'PKR', 'en')).toMatch(/1,500$/);
  });
  it('normalizes local phone formats', () => {
    expect(normalizePhone('0300 1234567', 'PK')).toBe('+923001234567');
    expect(normalizePhone('12', 'PK')).toBeNull();
  });
  it('never lets a manager hold owner-only permissions', () => {
    expect(permissionsFor('MANAGER', ['catalog.write', 'data.export', 'members.manage'])).toEqual(['catalog.write']);
  });
});
