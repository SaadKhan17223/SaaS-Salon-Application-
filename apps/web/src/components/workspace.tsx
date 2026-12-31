'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { WORKING_STATES, type Permission } from '@salon/contracts';
import type { Key } from '@salon/i18n';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import type { Workspace } from '@/lib/types';
import { useMe } from './account';
import { Icon, type IconName } from './icons';
import { Bell } from './notices';
import { Subscription } from './subscription';
import { BRAND, Button, cx, Dialog, LanguageSwitch, Loading, Problem, useAction } from './ui';

const Ctx = createContext<(Workspace & { live: boolean }) | null>(null);
/** The current workspace. `can` only decides what to show; the API makes the real decision. */
export function useWorkspace() {
  const ws = useContext(Ctx);
  if (!ws) throw new Error('Workspace is missing');
  return { ...ws, base: `/w/${ws.business.id}`, can: (p: Permission) => ws.permissions.includes(p) };
}

type NavItem = { path: string; label: Key; icon: IconName; any: Permission[] };
const NAV: NavItem[] = [
  { path: '', label: 'nav.overview', icon: 'overview', any: ['appointments.read'] },
  { path: '/calendar', label: 'nav.calendar', icon: 'calendar', any: ['appointments.read'] },
  { path: '/calendar', label: 'nav.mySchedule', icon: 'calendar', any: ['appointments.own'] },
  { path: '/queue', label: 'nav.queue', icon: 'queue', any: ['appointments.read', 'appointments.own'] },
  { path: '/customers', label: 'nav.customers', icon: 'customers', any: ['customers.read'] },
  { path: '/payments', label: 'nav.payments', icon: 'payments', any: ['payments.write', 'reports.read'] },
  { path: '/services', label: 'nav.services', icon: 'services', any: ['catalog.write'] },
  { path: '/staff', label: 'nav.staff', icon: 'staff', any: ['staff.write'] },
  { path: '/commission', label: 'nav.commission', icon: 'commission', any: ['commission.manage', 'commission.own'] },
  { path: '/reports', label: 'nav.reports', icon: 'reports', any: ['reports.read'] },
  { path: '/subscription', label: 'nav.subscription', icon: 'subscription', any: ['subscription.read'] },
  { path: '/settings', label: 'nav.settings', icon: 'settings', any: ['settings.write'] },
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

  const live = useLive(ws && WORKING_STATES.includes(ws.access.state) ? `/w/${id}/live` : null, () => qc.invalidateQueries({ predicate: (x) => ['appts', 'queue', 'notices', 'payments'].includes(String(x.queryKey[0])) && x.queryKey[1] === id }));

  const items = !ws ? [] : NAV.filter((n) => n.any.some((p) => ws.permissions.includes(p)) && !(n.label === 'nav.mySchedule' && ws.permissions.includes('appointments.read')));
  const root = `/app/${id}`;
  useEffect(() => {
    // Send people without an overview straight to their first page.
    if (ws && path === root && items[0] && items[0].path !== '') router.replace(root + items[0].path);
  });

  const isOn = (p: string) => (p === '' ? path === root : path.startsWith(root + p));

  if (!ws) return <main id="main" className="mx-auto max-w-lg p-6">{q.error ? <Problem error={q.error} retry={() => q.refetch()} /> : <Loading />}</main>;
  const blocked = !WORKING_STATES.includes(ws.access.state);
  const signOut = async () => {
    await api('/auth/logout', { body: {} });
    location.assign('/login');
  };

  return (
    <Ctx.Provider value={{ ...ws, live }}>
      <div className="lg:grid lg:grid-cols-[17rem_1fr]">
        <header className="flex items-center justify-between gap-3 px-5 pt-5 lg:hidden">
          <p className="truncate text-lg font-semibold"><bdi>{ws.business.name}</bdi></p>
          <span className="flex items-center">{!blocked && <Bell />}<LanguageSwitch signedIn /></span>
        </header>
        <aside className="hidden p-4 pe-0 lg:block">
          <div className="glass sticky top-4 flex h-[calc(100dvh-2rem)] flex-col overflow-y-auto rounded-[1.75rem] p-3 [scrollbar-width:none]">
            <div className="px-3 pb-5 pt-3"><p className="truncate text-lg font-semibold"><bdi>{ws.business.name}</bdi></p><p className="truncate text-sm text-soft">{BRAND}</p></div>
            {!blocked && (
              <nav aria-label={t('nav.menu')} className="grid gap-0.5">
                <Bell withLabel />
                {items.map((n) => (
                  <Link key={n.label} href={root + n.path} aria-current={isOn(n.path) ? 'page' : undefined} className={cx('flex min-h-11 items-center gap-3 rounded-2xl px-3 transition-colors', isOn(n.path) ? 'bg-indigo font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_10px_20px_-12px_rgb(57_44_124/0.9)]' : 'hover:bg-white/80')}>
                    <Icon name={n.icon} />{t(n.label)}
                  </Link>
                ))}
              </nav>
            )}
            <div className="mt-auto px-3 pt-5">
              <p className="truncate font-medium"><bdi>{me.data?.user.name}</bdi></p>
              <p className="text-sm text-soft">{t(`role.${ws.role}`)}</p>
              <div className="-ms-1 mt-1 flex flex-wrap gap-x-3"><LanguageSwitch signedIn /><Button look="plain" onClick={signOut}>{t('auth.logout')}</Button></div>
            </div>
          </div>
        </aside>
        <div className="min-w-0">
          {ws.access.state === 'trialing' && ws.role === 'OWNER' && new Date(ws.access.trial!.expiresAt).getTime() - Date.now() < 30 * 86_400_000 && (
            <p className="mx-5 mt-4 w-fit rounded-full bg-lilac px-4 py-1.5 text-indigo-deep lg:mx-8">{t('trial.left', { date: `${dateLong(ws.access.trial!.expiresAt, ws.business.timezone)}` })}</p>
          )}
          {(ws.access.state === 'past_due' || ws.access.state === 'grace_period') && ws.role === 'OWNER' && !isOn('/subscription') && (
            <p className="mx-5 mt-4 w-fit rounded-full bg-brick-tint px-4 py-1.5 text-brick lg:mx-8"><Link href={`${root}/subscription`} className="font-semibold underline">{t('sub.dueBanner')}</Link></p>
          )}
          <main id="main" className="mx-auto max-w-7xl px-5 pb-32 pt-6 lg:px-8 lg:py-8">{blocked ? <Blocked ws={ws} /> : children}</main>
        </div>
      </div>
      <TabBar items={blocked ? [] : items} root={root} isOn={isOn} name={me.data?.user.name ?? ''} role={t(`role.${ws.role}`)} signOut={signOut} />
    </Ctx.Provider>
  );
}

/** Phones: the four most used pages within thumb reach, everything else one tap away. */
function TabBar({ items, root, isOn, name, role, signOut }: { items: NavItem[]; root: string; isOn: (p: string) => boolean; name: string; role: string; signOut: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const main = items.slice(0, 4);
  const rest = items.slice(4);
  const cell = 'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[1.4rem] text-[0.7rem] font-medium tracking-tight transition-colors';
  const active = 'bg-indigo text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]';
  return (
    <div className="lg:hidden">
      <nav aria-label={t('nav.menu')} className="glass fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md rounded-[1.75rem] p-1.5">
        {main.map((n) => <Link key={n.label} href={root + n.path} aria-current={isOn(n.path) ? 'page' : undefined} className={cx(cell, isOn(n.path) && active)}><Icon name={n.icon} /><span className="max-w-full truncate">{t(n.label)}</span></Link>)}
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cx(cell, rest.some((n) => isOn(n.path)) && active)}><Icon name="more" /><span>{t('nav.more')}</span></button>
      </nav>
      {open && (
        <Dialog title={name} onClose={() => setOpen(false)}>
          <p className="-mt-5 mb-4 text-soft">{role}</p>
          <ul className="grid gap-1">
            {rest.map((n) => <li key={n.label}><Link href={root + n.path} onClick={() => setOpen(false)} className={cx('flex min-h-13 items-center gap-4 rounded-2xl px-4 text-lg', isOn(n.path) ? 'bg-lilac font-semibold text-indigo-deep' : 'hover:bg-white')}><Icon name={n.icon} />{t(n.label)}</Link></li>)}
          </ul>
          <Button look="quiet" className="mt-5" onClick={signOut}>{t('auth.logout')}</Button>
        </Dialog>
      )}
    </div>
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
    <div className="grid gap-10">
    <div className="glass max-w-xl rounded-[2rem] p-7 sm:p-10">
      <h1 className="text-3xl">{t(suspended ? 'trial.suspended.title' : ws.access.state === 'cancelled' ? 'sub.ended.title' : 'trial.expired.title')}</h1>
      <div className="mt-4 grid gap-3 text-lg">
        {!suspended && !ws.access.trial && <p>{t('trial.none.body')}</p>}
        <p>{t('trial.expired.body')}</p>
        {!owner && <p className="text-soft">{t('trial.expired.staff')}</p>}
      </div>
      {owner && <div className="mt-7 grid justify-items-start gap-4"><Problem error={x.error} /><Button look="quiet" busy={x.busy} onClick={() => x.run()}>{t('trial.export')}</Button></div>}
    </div>
    {owner && !suspended && <Subscription />}
    </div>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl sm:text-4xl">{title}</h1>{children && <div className="flex flex-wrap gap-2">{children}</div>}</div>;
}
