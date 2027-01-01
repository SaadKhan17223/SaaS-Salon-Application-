'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Me } from '@/lib/types';
import { Avatar, Button, Chevron, Focused, Input, LinkButton, Loading, Notice, Problem, str, useAction, values } from './ui';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me') });

/** Secrets in emailed links travel in the fragment, which browsers never send to a server. */
export function useFragment(): string | null {
  const [v, set] = useState<string | null>(null);
  useEffect(() => set(location.hash.slice(1)), []);
  return v;
}

/** Someone who came from an invitation goes back to it after signing in, not to setting up a salon. */
const afterSignIn = (usual: string) => (location.hash.length > 1 ? `/invite${location.hash}` : usual);

/** Only on preview sites: opens the demo salon without an account. */
export function DemoButton({ onSign }: { onSign?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const a = useAction(async () => { await api('/demo/session', { body: {} }); router.push('/app'); });
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== '1') return null;
  return <div className="grid gap-2"><Button look={onSign ? 'plain' : 'quiet'} busy={a.busy} onClick={() => a.run()} className={onSign ? 'min-h-14 !rounded-full border border-white/45 !px-7 text-lg !text-white hover:bg-white/12 hover:!no-underline' : 'justify-self-start'}>{t('demo.open')}</Button>{!onSign && <p className="text-soft">{t('demo.body')}</p>}<Problem error={a.error} /></div>;
}

/** Only on preview sites: see the demo salon through each person's eyes. */
export function DemoPeople() {
  const { t } = useI18n();
  // A full page load, so nothing from the previous person stays on screen.
  const a = useAction(async (as: string) => { await api('/demo/session', { body: { as } }); location.href = '/app'; });
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== '1') return <Notice>{t('error.NOT_FOUND')}</Notice>;
  const row = 'flex min-h-16 w-full items-center gap-3.5 px-4 py-3 text-start hover:bg-white';
  const body = (k: 'owner' | 'reception' | 'staff' | 'barber' | 'customer') => <><Avatar name={t(`demo.${k}`)} /><span className="min-w-0 flex-1"><span className="block text-lg font-semibold leading-snug">{t(`demo.${k}`)}</span><span className="block text-soft">{t(`demo.${k}.body`)}</span></span><span className="text-brand"><Chevron /></span></>;
  return (
    <div className="grid gap-4">
      <ul className="pane divide-y divide-rule">
        {(['owner', 'reception', 'staff', 'barber'] as const).map((k) => <li key={k}><button type="button" disabled={a.busy} onClick={() => a.run(k)} className={row}>{body(k)}</button></li>)}
        <li><Link href="/b/demo-lahore" className={row}>{body('customer')}</Link></li>
      </ul>
      <Problem error={a.error} />
      <p className="text-soft">{t('demo.body')}</p>
    </div>
  );
}

export function LoginForm() {
  const { t } = useI18n();
  const router = useRouter();
  const a = useAction(async (f: FormData) => {
    await api('/auth/login', { body: { email: str(f, 'email'), password: String(f.get('password')) } });
    router.replace(afterSignIn('/app'));
  });
  return (
    <Focused title={t('auth.login.title')}>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
        <Input label={t('auth.email')} name="email" type="email" autoComplete="username" />
        <Input label={t('auth.password')} name="password" type="password" autoComplete="current-password" />
        <Problem error={a.error} />
        <Button type="submit" busy={a.busy}>{t('auth.login.submit')}</Button>
        <p className="flex flex-wrap justify-between gap-3">
          <Link href="/forgot" className="text-brand underline">{t('auth.forgot')}</Link>
          <span>{t('auth.login.none')} <Link href="/signup" className="text-brand underline">{t('auth.signup.submit')}</Link></span>
        </p>
        <DemoButton />
      </form>
    </Focused>
  );
}

export function SignupForm() {
  const { t, locale } = useI18n();
  const invite = useFragment();
  const router = useRouter();
  const a = useAction(async (f: FormData) => {
    await api('/auth/register', { body: { name: str(f, 'name'), email: str(f, 'email'), password: String(f.get('password')), locale } });
    router.replace(afterSignIn('/onboarding'));
  });
  return (
    <Focused title={t('auth.signup.title')} lead={t('auth.signup.body')}>
      <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
        <Input label={t('auth.name')} name="name" autoComplete="name" maxLength={120} />
        <Input label={t('auth.email')} name="email" type="email" autoComplete="email" />
        <Input label={t('auth.password')} hint={t('auth.passwordHint')} name="password" type="password" minLength={10} autoComplete="new-password" />
        <Problem error={a.error} />
        <Button type="submit" busy={a.busy}>{t('auth.signup.submit')}</Button>
        <p>{t('auth.signup.have')} <Link href={`/login${invite ? `#${invite}` : ''}`} className="text-brand underline">{t('auth.login.submit')}</Link></p>
      </form>
    </Focused>
  );
}

export function ForgotForm() {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const a = useAction(async (f: FormData) => {
    await api('/auth/forgot-password', { body: { email: str(f, 'email') } });
    setSent(true);
  });
  return (
    <Focused title={t('auth.forgot.title')}>
      {sent ? <Notice tone="ok">{t('auth.forgot.sent')}</Notice> : (
        <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
          <Input label={t('auth.email')} name="email" type="email" autoComplete="username" />
          <Problem error={a.error} />
          <Button type="submit" busy={a.busy}>{t('auth.forgot.submit')}</Button>
        </form>
      )}
    </Focused>
  );
}

export function ResetForm() {
  const { t } = useI18n();
  const token = useFragment();
  const [done, setDone] = useState(false);
  const a = useAction(async (f: FormData) => {
    await api('/auth/reset-password', { body: { token, password: String(f.get('password')) } });
    setDone(true);
  });
  return (
    <Focused title={t('auth.reset.title')}>
      {done ? <div className="grid gap-5"><Notice tone="ok">{t('auth.reset.done')}</Notice><LinkButton look="quiet" href={`/login#${token}`}>{t('auth.login.submit')}</LinkButton></div> : (
        <form onSubmit={(e) => a.run(values(e))} className="grid gap-5">
          <Input label={t('auth.password')} hint={t('auth.passwordHint')} name="password" type="password" minLength={10} autoComplete="new-password" />
          <Problem error={a.error} />
          <Button type="submit" busy={a.busy}>{t('auth.reset.submit')}</Button>
        </form>
      )}
    </Focused>
  );
}

export function InviteForm() {
  const { t } = useI18n();
  const router = useRouter();
  const token = useFragment();
  const me = useMe();
  const a = useAction(async () => {
    const r = await api<{ businessId: string }>('/invitations/accept', { body: { token } });
    router.replace(`/app/${r.businessId}`);
  });
  if (me.isLoading) return <Focused title={t('auth.invite.title')}><Loading /></Focused>;
  if (!me.data) {
    return (
      <Focused title={t('auth.invite.title')} lead={t('auth.invite.signin')}>
        <div className="flex flex-wrap gap-3"><LinkButton href="/login">{t('auth.login.submit')}</LinkButton><LinkButton href={`/signup#${token}`}>{t('auth.signup.submit')}</LinkButton></div>
      </Focused>
    );
  }
  return (
    <Focused title={t('auth.invite.title')} lead={t('auth.invite.body', { email: me.data.user.email })} signedIn>
      <div className="grid gap-5"><Problem error={a.error} /><Button busy={a.busy} onClick={() => a.run()}>{t('auth.invite.submit')}</Button></div>
    </Focused>
  );
}
