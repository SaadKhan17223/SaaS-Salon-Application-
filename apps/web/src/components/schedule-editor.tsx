'use client';
import type { Interval } from '@salon/contracts';
import { useI18n } from '@/lib/i18n';
import { Button } from './ui';

const toText = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (v: string, isEnd: boolean) => {
  const [h = 0, m = 0] = v.split(':').map(Number);
  const n = h * 60 + m;
  return isEnd && n === 0 ? 1440 : n; // "00:00" as an end means midnight tonight.
};

/** Weekly periods, used for opening hours, shifts and breaks. */
export function ScheduleEditor({ value, onChange, emptyText, template }: { value: Interval[]; onChange: (v: Interval[]) => void; emptyText: string; template: Omit<Interval, 'weekday'> }) {
  const { t, weekday } = useI18n();
  const replace = (old: Interval, next?: Interval) => onChange(value.flatMap((v) => (v === old ? (next ? [next] : []) : [v])));
  return (
    <ul className="divide-y divide-rule rounded-xl border border-rule bg-sheet">
      {[1, 2, 3, 4, 5, 6, 7].map((d) => {
        const rows = value.filter((v) => v.weekday === d);
        const last = rows.at(-1);
        return (
          <li key={d} className="grid gap-2 px-4 py-2 sm:grid-cols-[7rem_1fr_auto] sm:items-center">
            <span className="font-medium">{weekday(d)}</span>
            <div className="grid gap-2">
              {!rows.length && <span className="text-soft">{emptyText}</span>}
              {rows.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <input type="time" aria-label={`${weekday(d)}, ${t('staff.from')}`} className="control !w-auto" value={toText(r.startMin)} onChange={(e) => e.target.value && replace(r, { ...r, startMin: toMin(e.target.value, false) })} />
                  <span className="text-soft">–</span>
                  <input type="time" aria-label={`${weekday(d)}, ${t('staff.until')}`} className="control !w-auto" value={toText(r.endMin)} onChange={(e) => e.target.value && replace(r, { ...r, endMin: toMin(e.target.value, true) })} />
                  <Button look="plain" onClick={() => replace(r)}>{t('common.remove')}</Button>
                </div>
              ))}
            </div>
            <Button look="plain" className="justify-self-start" onClick={() => {
              const startMin = last ? Math.min(last.endMin + 60, 1380) : template.startMin;
              onChange([...value, { weekday: d, startMin, endMin: last ? Math.min(startMin + 60, 1440) : template.endMin }]);
            }}>{t('staff.addPeriod')}</Button>
          </li>
        );
      })}
    </ul>
  );
}
