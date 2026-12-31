import { DateTime } from 'luxon';
import { AppError } from './errors';

/** The instants covering two local dates, both included. */
export function dayRange(zone: string, from: string, to: string, maxDays = 366) {
  const days = DateTime.fromISO(to).diff(DateTime.fromISO(from), 'days').days;
  if (!(days >= 0 && days <= maxDays)) throw new AppError(400, 'RANGE_INVALID', { maxDays });
  return {
    gte: DateTime.fromISO(from, { zone }).startOf('day').toJSDate(),
    lt: DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf('day').toJSDate(),
  };
}
export const localDate = (at: Date, zone: string): string => DateTime.fromJSDate(at, { zone }).toISODate()!;
