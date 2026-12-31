'use client';
import type { Interval } from '@salon/contracts';
import { useI18n } from '@/lib/i18n';
import { Button } from './ui';

const sameTimes = (a: Interval[], b: Interval[]) => a.length === b.length && a.every((x, i) => x.startMin === b[i]!.startMin && x.endMin === b[i]!.endMin);

const toText = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (v: string, isEnd: boolean) => {
  const [h = 0, m = 0] = v.split(':').map(Number);
  const n = h * 60 + m;
  return isEnd && n === 0 ? 1440 : n; // "00:00" as an end means midnight tonight.
};

/** Weekly periods, used for opening hours, shifts and breaks. Tick a day, set its times, copy them to the rest. */
export function ScheduleEditor({ value, onChange, emptyText, template }: { value: Interval[]; onChange: (v: Interval[]) => void; emptyText: string; template: Omit<Interval, 'weekday'> }) {
  const { t, weekday } = useI18n();
  const replace = (old: Interval, next?: Interval) => onChange(value.flatMap((v) => (v === old ? (next ? [next] : []) : [v])));
  const of = (d: number) => value.filter((v) => v.weekday === d);
  const on = [1, 2, 3, 4, 5, 6, 7].filter((d) => of(d).length);
  const model = on.length ? of(on[0]!) : [];
  const setDay = (d: number, rows: Interval[]) => onChange([...value.filter((v) => v.weekday !== d), ...rows.map((r) => ({ ...r, weekday: d }))]);
  return (
    <div className="grid gap-2">
      <ul className="divide-y divide-rule pane">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => {
          const rows = of(d);
          const last = rows.at(-1);
          return (
            <li key={d} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5">
              <label className="flex min-h-11 w-34 cursor-pointer items-center gap-3 font-medium"><input type="checkbox" className="size-5 shrink-0 accent-indigo" checked={!!rows.length} onChange={(e) => setDay(d, e.target.checked ? (model.length ? model : [{ ...template, weekday: d }]) : [])} />{weekday(d)}</label>
              {!rows.length ? <span className="text-soft">{emptyText}</span> : (
                <div className="order-last grid basis-full gap-1.5 sm:order-none sm:basis-auto">
                  {rows.map((r, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-1.5">
                      <input type="time" aria-label={`${weekday(d)}, ${t('staff.from')}`} className="control !w-auto !px-2" value={toText(r.startMin)} onChange={(e) => e.target.value && replace(r, { ...r, startMin: toMin(e.target.value, false) })} />
                      <span aria-hidden className="text-soft">–</span>
                      <input type="time" aria-label={`${weekday(d)}, ${t('staff.until')}`} className="control !w-auto !px-2" value={toText(r.endMin)} onChange={(e) => e.target.value && replace(r, { ...r, endMin: toMin(e.target.value, true) })} />
                      {i > 0 && <Button look="plain" onClick={() => replace(r)}>{t('common.remove')}</Button>}
                    </div>
                  ))}
                </div>
              )}
              {rows.length > 0 && rows.length < 3 && <Button look="plain" className="ms-auto !min-w-11 text-xl" aria-label={`${weekday(d)}, ${t('staff.addPeriod')}`} title={t('staff.addPeriod')} onClick={() => { const startMin = Math.min(last!.endMin + 60, 1380); onChange([...value, { weekday: d, startMin, endMin: Math.min(startMin + 60, 1440) }]); }}>+</Button>}
            </li>
          );
        })}
      </ul>
      {on.length > 1 && !on.every((d) => sameTimes(of(d), model)) && <Button look="quiet" className="justify-self-start" onClick={() => onChange(on.flatMap((weekday) => model.map((r) => ({ ...r, weekday }))))}>{t('staff.copyDay', { day: weekday(on[0]!) })}</Button>}
    </div>
  );
}
