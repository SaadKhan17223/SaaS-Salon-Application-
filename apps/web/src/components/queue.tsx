'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { useFragment } from './account';
import { cx, Focused, Loading, Ltr, Names, Notice, Problem } from './ui';

export type QueueStatus = 'WAITING' | 'PAUSED' | 'IN_SERVICE' | 'COMPLETED' | 'REMOVED';
interface Place { salon: { name: string; phone: string; timezone: string }; number: number; status: QueueStatus; ahead: number | null; estimatedStart: string | null; services: { name: string; nameUr: string | null }[] }

/** What a waiting customer sees on their own phone. */
export function MyPlacePage() {
  const { t, time, locale } = useI18n();
  const token = useFragment();
  const q = useQuery({ queryKey: ['place', token], enabled: !!token, queryFn: () => api<Place>(`/public/queue/${token}`), refetchInterval: 30_000 });
  const open = q.data && (q.data.status === 'WAITING' || q.data.status === 'PAUSED');
  useLive(token && open ? `/public/queue/${token}/live` : null, () => void q.refetch());
  useEffect(() => { if (q.data) document.title = `${q.data.number}, ${q.data.salon.name}`; }, [q.data]);
  if (token === '' || (q.error instanceof ApiError && q.error.status === 404)) return <Focused title={t('book.notFound')}>{null}</Focused>;
  const p = q.data;
  if (!p) return <Focused title={t('nav.queue')}>{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</Focused>;
  const line = { WAITING: p.ahead ? t('queue.ahead', { n: p.ahead }) : t('queue.next'), PAUSED: t('queue.youPaused'), IN_SERVICE: t('queue.yourTurn'), COMPLETED: t('queue.youDone'), REMOVED: t('queue.youRemoved') }[p.status];
  return (
    <Focused title={p.salon.name} lead={<Names list={p.services.map((s) => (locale === 'ur' && s.nameUr) || s.name)} />}>
      <div className="grid justify-items-start gap-4">
        <p className="text-lg">{t('queue.yourNumber')}</p>
        <p className={cx('rounded-t-full rounded-b-[2rem] px-14 pb-8 pt-16 text-8xl shadow-[inset_0_2px_0_rgb(255_255_255/0.9)] font-semibold leading-none', p.status === 'IN_SERVICE' ? 'bg-gold-tint text-gold' : 'bg-brand-tint text-brand-deep')}><Ltr>{p.number}</Ltr></p>
        <p role="status" className="text-2xl font-semibold">{line}</p>
        {p.status === 'WAITING' && p.estimatedStart && <p>{t('queue.estimate', { time: time(p.estimatedStart, p.salon.timezone) })}<span className="block text-soft">{t('queue.estimateNote')}</span></p>}
        {p.status === 'WAITING' && !p.estimatedStart && <Notice tone="info">{t('queue.notToday')}</Notice>}
        <a href={`tel:${p.salon.phone}`} className="text-brand underline"><Ltr>{p.salon.phone}</Ltr></a>
      </div>
    </Focused>
  );
}
