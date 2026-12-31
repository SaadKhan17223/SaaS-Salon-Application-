import { DateTime } from 'luxon';

/** Pure availability maths. No database, no clock: every input is a parameter. */
export interface Weekly {
  weekday: number;
  startMin: number;
  endMin: number;
}
export interface Span {
  start: number; // epoch ms, inclusive
  end: number; // epoch ms, exclusive
}
export interface DayInput {
  date: string; // local calendar date, YYYY-MM-DD
  timezone: string;
  closed: boolean; // holiday
  hours: Weekly[];
  shifts: Weekly[];
  breaks: Weekly[];
  leaves: Span[];
}

/**
 * Wall-clock minutes to an instant. Setting hour and minute, rather than adding minutes to
 * midnight, keeps 09:00 at 09:00 on days when the clocks change.
 */
function toSpans(rules: Weekly[], date: string, timezone: string): Span[] {
  const day = DateTime.fromISO(date, { zone: timezone });
  const at = (min: number) =>
    (min === 1440 ? day.plus({ days: 1 }).startOf('day') : day.set({ hour: Math.floor(min / 60), minute: min % 60 })).toMillis();
  return rules
    .filter((r) => r.weekday === day.weekday)
    .map((r) => ({ start: at(r.startMin), end: at(r.endMin) }))
    .filter((s) => s.start < s.end)
    .sort((a, b) => a.start - b.start);
}

export function intersect(a: Span[], b: Span[]): Span[] {
  return a.flatMap((x) =>
    b.map((y) => ({ start: Math.max(x.start, y.start), end: Math.min(x.end, y.end) })).filter((s) => s.start < s.end),
  );
}

export function subtract(from: Span[], remove: Span[]): Span[] {
  return remove.reduce<Span[]>(
    (left, r) =>
      left.flatMap((s) => {
        if (r.end <= s.start || r.start >= s.end) return [s];
        return [
          { start: s.start, end: r.start },
          { start: r.end, end: s.end },
        ].filter((x) => x.start < x.end);
      }),
    from,
  );
}

/** Joins touching windows, so a service can run across two back-to-back shifts. */
function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** When this staff member is at work: open hours ∩ shift − breaks − leave. */
export function workWindows(d: DayInput): Span[] {
  if (d.closed) return [];
  const span = (rules: Weekly[]) => toSpans(rules, d.date, d.timezone);
  return subtract(merge(intersect(merge(span(d.hours)), merge(span(d.shifts)))), [...span(d.breaks), ...d.leaves]);
}

/**
 * The service itself must fit inside working time. The buffer after it may run into a break or
 * past closing, but must not touch another booking, which matches the database constraint.
 */
export function fits(start: number, durationMin: number, bufferMin: number, work: Span[], busy: Span[]): boolean {
  const end = start + durationMin * 60_000;
  const blocked = end + bufferMin * 60_000;
  return work.some((w) => w.start <= start && end <= w.end) && !busy.some((b) => b.start < blocked && start < b.end);
}

export interface SlotOptions {
  durationMin: number;
  bufferMin: number;
  stepMin: number;
  notBefore: number;
  notAfter: number;
}

export function slots(work: Span[], busy: Span[], o: SlotOptions): number[] {
  const out: number[] = [];
  for (const w of work) {
    for (let t = w.start; t + o.durationMin * 60_000 <= w.end; t += o.stepMin * 60_000) {
      if (t >= o.notBefore && t <= o.notAfter && fits(t, o.durationMin, o.bufferMin, work, busy)) out.push(t);
    }
  }
  return out;
}
