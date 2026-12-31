'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useMe } from '@/components/account';
import { LinkButton, Loading, Problem } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** Sends people to their only workspace, to setup, or to a choice when they belong to several. */
export default function Page() {
  const router = useRouter();
  const { t } = useI18n();
  const me = useMe();
  const open = me.data?.workspaces.filter((w) => w.status !== 'DRAFT') ?? [];
  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) router.replace('/login');
    if (me.data && !open.length) router.replace('/onboarding');
    if (open.length === 1) router.replace(`/app/${open[0]!.id}`);
  });
  return (
    <main id="main" className="mx-auto grid max-w-lg gap-3 p-6">
      {open.length > 1 ? open.map((w) => <LinkButton key={w.id} look="quiet" href={`/app/${w.id}`}><bdi>{w.name}</bdi> <span className="font-normal text-soft">{t(`role.${w.role}`)}</span></LinkButton>) : me.error ? <Problem error={me.error} retry={() => me.refetch()} /> : <Loading />}
    </main>
  );
}
