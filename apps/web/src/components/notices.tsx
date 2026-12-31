'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { hasKey, type Key } from '@salon/i18n';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { AppointmentDialog } from './appointments';
import { Icon } from './icons';
import { cx, Dialog, Ltr } from './ui';
import { useWorkspace } from './workspace';

interface Feed { unread: number; items: { id: string; type: string; data: { appointmentId?: string; at?: string; name?: string; date?: string }; createdAt: string; readAt: string | null }[] }

export function Bell({ withLabel }: { withLabel?: boolean }) {
  const { t, dateTime } = useI18n();
  const { base, business, live } = useWorkspace();
  const qc = useQueryClient();
  const key = ['notices', business.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Feed>(`${base}/notifications`), refetchInterval: live ? 120_000 : 30_000 });
  const [open, setOpen] = useState(false);
  const [appt, setAppt] = useState<string | null>(null);
  const unread = q.data?.unread ?? 0;
  const close = async () => {
    setOpen(false);
    if (unread) { await api(`${base}/notifications/read`, { body: {} }).catch(() => undefined); await qc.invalidateQueries({ queryKey: key }); }
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={unread ? t('note.unread', { n: unread }) : t('note.title')} className={cx('relative flex min-h-11 items-center gap-3 rounded-2xl px-3 transition-colors hover:bg-white/12', withLabel && 'w-full')}>
        <span className="relative"><Icon name="bell" />{unread > 0 && <span className="absolute -end-1.5 -top-1.5 grid min-w-4.5 place-items-center rounded-full bg-brick px-1 text-[0.68rem] font-semibold leading-[1.125rem] text-white"><Ltr>{unread > 9 ? '9+' : unread}</Ltr></span>}</span>
        {withLabel && t('note.title')}
      </button>
      {open && (
        <Dialog title={t('note.title')} onClose={close}>
          {!q.data?.items.length ? <p className="text-soft">{t('note.none')}</p> : (
            <ul className="grid gap-1.5">
              {q.data.items.map((n) => {
                const k = `note.${n.type}`;
                const text = hasKey(k) ? t(k as Key, { name: n.data.name ?? '', at: n.data.at ? dateTime(n.data.at, business.timezone) : '', date: n.data.date ? dateTime(n.data.date, business.timezone) : '' }) : n.type;
                const body = <><span className={cx('block', !n.readAt && 'font-semibold')}>{text}</span><span className="text-sm text-soft">{dateTime(n.createdAt, business.timezone)}</span></>;
                return <li key={n.id}>{n.data.appointmentId ? <button type="button" onClick={() => { void close(); setAppt(n.data.appointmentId!); }} className="w-full rounded-2xl px-4 py-2.5 text-start hover:bg-white">{body}</button> : <div className="px-4 py-2.5">{body}</div>}</li>;
              })}
            </ul>
          )}
        </Dialog>
      )}
      {appt && <AppointmentDialog id={appt} onClose={() => setAppt(null)} />}
    </>
  );
}
