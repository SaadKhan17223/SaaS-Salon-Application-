'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { Permission } from '@salon/contracts';
import type { Key } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import type { Workspace } from '@/lib/types';
import { useMe } from './account';
import { BRAND, Button, cx, LanguageSwitch, Loading, Problem, useAction } from './ui';

const Ctx = createContext<(Workspace & { live: boolean }) | null>(null);
/** The current workspace. `can` only decides what to show; the API makes the real decision. */
export function useWorkspace() {
  const ws = useContext(Ctx);
  if (!ws) throw new Error('Workspace is missing');
  return { ...ws, base: `/w/${ws.business.id}`, can: (p: Permission) => ws.permissions.includes(p) };
}

const NAV: { path: string; label: Key; any: Permission[] }[] = [
  { path: '', label: 'nav.overview', any: ['appointments.read'] },
  { path: '/calendar', label: 'nav.calendar', any: ['appointments.read'] },
  { path: '/calendar', label: 'nav.mySchedule', any: ['appointments.own'] },
  { path: '/queue', label: 'nav.queue', any: ['appointments.read', 'appointments.own'] },
  { path: '/customers', label: 'nav.customers', any: ['customers.read'] },
  { path: '/services', label: 'nav.services', any: ['catalog.write'] },
  { path: '/staff', label: 'nav.staff', any: ['staff.write'] },
  { path: '/commission', label: 'nav.commission', any: ['commission.manage', 'commission.own'] },
  { path: '/settings', label: 'nav.settings', any: ['settings.write'] },
];

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const path = usePathname();
  const router = useRouter();
  const { t, dateLong } = useI18n();
  const me = useMe();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ws', id], queryFn: () => api<Workspace>(`/w/${id}`), refetchInterval: 60_000 });
  const ws = q.data;

  useEffect(() => {
    if (q.error instanceof ApiError && q.error.status === 401) router.replace('/login');
    if (ws?.access.state === 'draft') router.replace('/onboarding');
  }, [q.error, ws, router]);

  const live = useLive(ws?.access.state === 'trialing' ? `/w/${id}/live` : null, () => qc.invalidateQueries({ predicate: (x) => (x.queryKey[0] === 'appts' || x.queryKey[0] === 'queue') && x.queryKey[1] === id }));

  const items = !ws ? [] : NAV.filter((n) => n.any.some((p) => ws.permissions.includes(p)) && !(n.label === 'nav.mySchedule' && ws.permissions.includes('appointments.read')));
  const root = `/app/${id}`;
  useEffect(() => {
    // Send people without an overview straight to their first page.
    if (ws && path === root && items[0] && items[0].path !== '') router.replace(root + items[0].path);
  });

  if (!ws) return <main id="main" className="mx-auto max-w-lg p-6">{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</main>;
  const blocked = ws.access.state === 'expired' || ws.access.state === 'suspended';
  const signOut = async () => {
    await api('/auth/logout', { body: {} });
    location.assign('/login');
  };

  return (
    <Ctx.Provider value={{ ...ws, live }}>
      <div className="lg:grid lg:grid-cols-[15rem_1fr]">
        <header className="border-b border-rule bg-sheet lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:border-b-0 lg:border-e">
          <div className="flex items-center justify-between gap-3 px-5 pt-4 lg:block lg:pt-6">
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold" dir="auto">{ws.business.name}</p>
              <p className="truncate text-sm text-soft">{BRAND}</p>
            </div>
            <div className="flex lg:hidden"><LanguageSwitch signedIn /><Button look="plain" onClick={signOut}>{t('auth.logout')}</Button></div>
          </div>
          {!blocked && (
            <nav aria-label={t('nav.menu')} className="mt-3 flex gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] lg:mt-7 lg:flex-col">
              {items.map((n) => {
                const href = root + n.path;
                const on = n.path === '' ? path === root : path.startsWith(href);
                return <Link key={n.label} href={href} aria-current={on ? 'page' : undefined} className={cx('flex min-h-11 shrink-0 items-center rounded-lg px-3', on ? 'bg-lilac font-semibold text-indigo-deep' : 'hover:bg-paper')}>{t(n.label)}</Link>;
              })}
            </nav>
          )}
          <div className="mt-auto hidden border-t border-rule px-5 py-4 lg:block">
            <p className="truncate" dir="auto">{me.data?.user.name}</p>
            <p className="text-sm text-soft">{t(`role.${ws.role}`)}</p>
            <div className="-ms-1 mt-1 flex flex-wrap gap-x-3"><LanguageSwitch signedIn /><Button look="plain" onClick={signOut}>{t('auth.logout')}</Button></div>
          </div>
        </header>
        <div className="min-w-0">
          {ws.access.state === 'trialing' && ws.role === 'OWNER' && new Date(ws.access.trial!.expiresAt).getTime() - Date.now() < 30 * 86_400_000 && (
            <p className="border-b border-rule bg-lilac px-5 py-2 text-indigo-deep lg:px-8">{t('trial.left', { date: `${dateLong(ws.access.trial!.expiresAt, ws.business.timezone)}` })}</p>
          )}
          <main id="main" className="mx-auto max-w-7xl px-5 py-7 lg:px-8">{blocked ? <Blocked ws={ws} /> : children}</main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

export function useExport() {
  const { base, business } = useWorkspace();
  return useAction(async () => {
    const data = await api<unknown>(`${base}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${business.slug}-export.json` });
    a.click();
    URL.revokeObjectURL(url);
  });
}

function Blocked({ ws }: { ws: Workspace }) {
  const { t } = useI18n();
  const owner = ws.role === 'OWNER';
  const x = useExport();
  const suspended = ws.access.state === 'suspended';
  return (
    <div className="max-w-xl py-10">
      <h1 className="text-3xl">{t(suspended ? 'trial.suspended.title' : 'trial.expired.title')}</h1>
      <div className="mt-4 grid gap-3 text-lg">
        {!suspended && !ws.access.trial && <p>{t('trial.none.body')}</p>}
        <p>{t('trial.expired.body')}</p>
        <p className="text-soft">{t(owner ? 'trial.expired.next' : 'trial.expired.staff')}</p>
      </div>
      {owner && <div className="mt-7 grid justify-items-start gap-4"><Problem error={x.error} /><Button busy={x.busy} onClick={() => x.run()}>{t('trial.export')}</Button></div>}
    </div>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl">{title}</h1>{children && <div className="flex flex-wrap gap-2">{children}</div>}</div>;
}
