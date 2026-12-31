import { describe, expect, it } from 'vitest';
import { canTransition, formatMoney, normalizePhone, parseMoney, permissionsFor } from '@salon/contracts';
import { fits, slots, workWindows, type DayInput } from '../src/scheduling/availability';

const every = (startMin: number, endMin: number) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMin, endMin }));
const day = (o: Partial<DayInput> = {}): DayInput => ({
  date: '2027-01-11', timezone: 'Asia/Karachi', closed: false, hours: every(540, 1020), shifts: every(540, 1020), breaks: [], leaves: [], ...o,
});
const ms = (iso: string) => Date.parse(iso);
const starts = (d: DayInput, durationMin = 60, stepMin = 60) =>
  slots(workWindows(d), [], { durationMin, bufferMin: 0, stepMin, notBefore: 0, notAfter: Infinity }).map((t) => new Date(t).toISOString().slice(11, 16));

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
