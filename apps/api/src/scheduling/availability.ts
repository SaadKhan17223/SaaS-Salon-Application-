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

/** One service to place, and what is known about who may do it. */
export interface Part {
  durationMin: number;
  bufferMin: number;
  serviceId: string;
  staffId?: string | null;
}
export interface Person {
  staffId: string;
  offers: Set<string>;
  work: Span[];
  busy: Span[];
}
export interface Placed {
  staffId: string;
  start: number;
  end: number;
  blocked: number;
}

/**
 * Places services back to back from `start`, or returns null when they do not all fit.
 * One person doing everything is preferred. Otherwise work passes on only when it has to, to
 * whoever comes first in `people`. When one person does several services in a row, clean-up
 * waits until their last one, using the longest of those buffers.
 */
export function place(start: number, parts: Part[], people: Person[]): Placed[] | null {
  let at = start;
  const times = parts.map((p) => {
    const s = at;
    at += p.durationMin * 60_000;
    return { start: s, end: at };
  });
  const options = parts.map((p, i) =>
    people.filter((w) => w.offers.has(p.serviceId) && (!p.staffId || p.staffId === w.staffId) && fits(times[i]!.start, p.durationMin, 0, w.work, w.busy)),
  );
  if (options.some((o) => !o.length)) return null;

  const close = (who: Person[]): Placed[] | null => {
    const out = who.map((w, i) => ({ staffId: w.staffId, ...times[i]!, blocked: times[i]!.end }));
    for (let i = 0; i < out.length; ) {
      let last = i;
      let buffer = parts[i]!.bufferMin;
      while (last + 1 < out.length && who[last + 1] === who[i]) buffer = Math.max(buffer, parts[++last]!.bufferMin);
      const run = out[last]!;
      run.blocked = run.end + buffer * 60_000;
      if (who[i]!.busy.some((b) => b.start < run.blocked && run.end < b.end)) return null;
      if (out.some((x, j) => j > last && x.staffId === run.staffId && x.start < run.blocked)) return null;
      i = last + 1;
    }
    return out;
  };

  for (const w of options[0]!) {
    const whole = options.every((o) => o.includes(w)) ? close(parts.map(() => w)) : null;
    if (whole) return whole;
  }
  // Services share nothing but clean-up time, so few combinations ever fail. The cap keeps a
  // contrived set of buffers from making this slow; giving up only hides a time, never overbooks.
  let budget = 500;
  const search = (who: Person[]): Placed[] | null => {
    if (who.length === parts.length) return budget-- > 0 ? close(who) : null;
    const prev = who.at(-1);
    const next = options[who.length]!;
    for (const w of prev && next.includes(prev) ? [prev, ...next.filter((x) => x !== prev)] : next) {
      if (budget <= 0) return null;
      const found = search([...who, w]);
      if (found) return found;
    }
    return null;
  };
  return search([]);
}

export interface SlotOptions {
  stepMin: number;
  notBefore: number;
  notAfter: number;
}

/** Every start time that works for all the services together. */
export function slots(parts: Part[], people: Person[], o: SlotOptions): { start: number; placed: Placed[] }[] {
  const first = parts[0];
  if (!first) return [];
  const starts = new Set<number>();
  for (const w of people) {
    if (!w.offers.has(first.serviceId) || (first.staffId && first.staffId !== w.staffId)) continue;
    for (const s of w.work) {
      for (let t = s.start; t + first.durationMin * 60_000 <= s.end; t += o.stepMin * 60_000) {
        if (t >= o.notBefore && t <= o.notAfter) starts.add(t);
      }
    }
  }
  return [...starts].sort((a, b) => a - b).flatMap((start) => {
    const placed = place(start, parts, people);
    return placed ? [{ start, placed }] : [];
  });
}

/**
 * Estimated start for each waiting visit, in queue order, assuming services take their usual time.
 * Each estimate takes up the time of whoever would do it, so later visits wait behind earlier ones.
 * Null means it does not fit today. Always an estimate, never a promise.
 */
export function estimateQueue(now: number, visits: Part[][], people: Person[]): (number | null)[] {
  // Someone still busy past their planned end will not be free this very minute.
  const soon = now + 5 * 60_000;
  const crew = people.map((p) => ({ ...p, busy: p.busy.map((b) => ({ ...b })) }));
  return visits.map((parts) => {
    const starts = new Set<number>([now]);
    for (const p of crew) for (const t of [...p.work.map((w) => w.start), ...p.work.map((w) => w.end), ...p.busy.map((b) => b.end)]) if (t > now) starts.add(t);
    for (const at of [...starts].sort((a, b) => a - b)) {
      const placed = place(at, parts, crew);
      if (!placed) continue;
      for (const x of placed) crew.find((p) => p.staffId === x.staffId)!.busy.push({ start: x.start, end: Math.max(x.blocked, soon) });
      return at;
    }
    return null;
  });
}
