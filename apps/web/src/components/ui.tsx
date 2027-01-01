'use client';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import type { AppointmentStatus } from '@salon/contracts';
import { ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME || 'Salon Workspace';
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

const base = 'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 py-1.5 font-semibold transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.97] disabled:opacity-55';
const looks = {
  primary: 'bg-brand text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.28),0_10px_22px_-10px_rgb(var(--shade)/0.75)] hover:bg-brand-deep',
  gold: 'bg-marigold text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.55),0_12px_24px_-12px_rgb(var(--shade)/0.7)] hover:bg-marigold-deep',
  quiet: 'border border-white bg-white/65 text-ink shadow-[inset_0_0_0_1px_rgb(var(--line)/0.12),0_6px_16px_-10px_rgb(var(--shade)/0.5)] hover:bg-white',
  plain: 'text-brand underline-offset-4 hover:underline px-1',
  danger: 'border border-brick/45 bg-white/65 text-brick hover:bg-brick-tint',
};
type Look = keyof typeof looks;
export function Button({ look = 'primary', busy, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={cx(base, looks[look], className)}>
      {children}
    </button>
  );
}
export function LinkButton({ look = 'primary', className, ...p }: ComponentProps<typeof Link> & { look?: Look }) {
  return <Link {...p} className={cx(base, looks[look], className)} />;
}

export function Field({ label, hint, optional, children, className }: { label: string; hint?: string; optional?: boolean; className?: string; children: (id: { id: string; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const { t } = useI18n();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block font-medium">
        {label} {optional && <span className="font-normal text-soft">({t('common.optional')})</span>}
      </label>
      {children({ id, 'aria-describedby': hint ? `${id}-h` : undefined })}
      {hint && <p id={`${id}-h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}
type InputProps = Omit<ComponentProps<'input'>, 'id'> & { label: string; hint?: string; optional?: boolean };
/** Emails, phones, codes and links stay left-to-right inside Urdu screens. */
const LTR = new Set(['email', 'tel', 'password', 'url']);
export function Input({ label, hint, optional, className, ...p }: InputProps) {
  return (
    <Field label={label} hint={hint} optional={optional} className={className}>
      {(a) => <input {...a} required={!optional} dir={LTR.has(p.type ?? '') ? 'ltr' : 'auto'} {...p} className="control" />}
    </Field>
  );
}
export function Select({ label, children, className, optional, ...p }: Omit<ComponentProps<'select'>, 'id'> & { label: string; optional?: boolean }) {
  return (
    <Field label={label} className={className} optional={optional}>
      {(a) => <select {...a} {...p} className="control">{children}</select>}
    </Field>
  );
}
export function Check({ label, ...p }: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" {...p} className="size-5 shrink-0 accent-brand" />
      <span>{label}</span>
    </label>
  );
}

/** Options most people never need. Opens by itself when something inside needs fixing. */
export function More({ label, children, open, className }: { label?: string; children: ReactNode; open?: boolean; className?: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (open) ref.current!.open = true; }, [open]);
  return (
    <details ref={ref} onInvalidCapture={() => { ref.current!.open = true; }} className={cx('group', className)}>
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-full font-semibold text-brand [&::-webkit-details-marker]:hidden"><span className="transition-transform group-open:rotate-90"><Chevron /></span>{label ?? t('common.more')}</summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

/** One choice out of a few, always visible. */
export function Pills<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: (readonly [T, ReactNode])[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cx('flex w-fit max-w-full overflow-x-auto rounded-full bg-white/60 p-1 shadow-[inset_0_0_0_1px_rgb(var(--line)/0.12)] [scrollbar-width:none]', className)}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cx('min-h-10 shrink-0 grow whitespace-nowrap rounded-full px-4 transition-colors', value === v ? 'bg-brand font-semibold text-white' : 'hover:bg-white/70')}>{text}</button>)}
    </div>
  );
}
/** Separate choices as large targets, for a phone held in one hand. */
export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: (readonly [T, ReactNode])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cx('min-h-11 rounded-full border px-4 transition-colors', value === v ? 'border-brand bg-brand font-semibold text-white' : 'border-white bg-white/70 shadow-[inset_0_0_0_1px_rgb(var(--line)/0.12)] hover:bg-white')}>{text}</button>)}
    </div>
  );
}

export function Notice({ tone = 'error', children }: { tone?: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const c = { error: 'bg-brick-tint text-brick', ok: 'bg-leaf-tint text-leaf', info: 'bg-brand-tint text-brand-deep' }[tone];
  return <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-2xl px-4 py-3', c)}>{children}</div>;
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  const { errorText, t } = useI18n();
  if (!error) return null;
  return (
    <Notice>
      {errorText(error instanceof ApiError ? error.code : 'INTERNAL')}{' '}
      {retry && <button type="button" onClick={retry} className="font-semibold underline">{t('common.retry')}</button>}
    </Notice>
  );
}
export function Loading() {
  return <p role="status" className="py-10 text-soft">{useI18n().t('common.loading')}…</p>;
}

const tones: Record<AppointmentStatus, string> = {
  PENDING_CONFIRMATION: 'bg-white/80 border border-dashed border-rule-strong',
  CONFIRMED: 'bg-brand-tint text-brand-deep',
  CHECKED_IN: 'bg-brand text-white',
  IN_PROGRESS: 'bg-gold-tint text-gold',
  COMPLETED: 'bg-done text-soft',
  CANCELLED: 'bg-paper text-soft border border-rule line-through',
  NO_SHOW: 'bg-brick-tint text-brick',
};
export const statusTone = (s: AppointmentStatus) => tones[s];
export function Status({ value }: { value: AppointmentStatus }) {
  return <span className={cx('inline-block shrink-0 rounded-full px-2.5 py-0.5 text-sm font-medium no-underline', tones[value].replace('line-through', ''))}>{useI18n().t(`status.${value}`)}</span>;
}
/** Keeps phone numbers and references readable inside right-to-left text. */
export const Ltr = ({ children }: { children: ReactNode }) => <bdi dir="ltr">{children}</bdi>;

/** Joins names of mixed scripts, each keeping its own direction. */
export function Names({ list }: { list: string[] }) {
  const { locale } = useI18n();
  return <>{[...new Set(list)].map((n, i) => <span key={n}>{i > 0 && (locale === 'ur' ? '، ' : ', ')}<bdi>{n}</bdi></span>)}</>;
}

/** Runs an async action with busy and error state. */
export function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (...a: A) => {
    setBusy(true);
    setError(null);
    try {
      await fn(...a);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, clear: () => setError(null) };
}
export const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return new FormData(e.currentTarget);
};
export const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Drawn directly in the page body, so it never picks up the colours of the place it was opened from. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className={cx('m-auto max-h-[92dvh] text-ink w-[calc(100%-1.5rem)] overflow-y-auto glass rounded-[1.75rem] !bg-[linear-gradient(160deg,rgb(255_255_255/0.95),rgb(var(--panel)/0.94))] p-0', wide ? 'max-w-3xl' : 'max-w-xl')}
    >
      <div className="p-5 sm:p-7">
        <div className="mb-5 flex items-start justify-between gap-4">
          <h2 className="text-2xl">{title}</h2>
          <Button look="plain" onClick={onClose}>{t('common.close')}</Button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}

/** A person's first letter on a colour of their own, so a list can be scanned without reading. */
const faces = ['bg-brand-tint text-brand-deep', 'bg-gold-tint text-gold', 'bg-blush text-brick', 'bg-leaf-tint text-leaf'];
export function Avatar({ name, className }: { name: string; className?: string }) {
  const n = [...name].reduce((a, c) => a + c.codePointAt(0)!, 0);
  return <span aria-hidden className={cx('grid size-12 shrink-0 place-items-center rounded-2xl text-xl font-semibold', faces[n % faces.length], className)}>{[...name.trim()][0]?.toUpperCase()}</span>;
}

/** The sign and awning at the top of every public page. */
export function Shopfront({ children, bar }: { children?: ReactNode; bar: ReactNode }) {
  return (
    <>
      <div className="sign">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-5 [&_a]:text-white [&_button]:text-white max-sm:[&_nav_a]:px-2.5 max-sm:[&_nav_button]:px-2.5">{bar}</div>
        {children}
      </div>
      <div aria-hidden className="awning" />
    </>
  );
}

export function LanguageSwitch({ signedIn = false }: { signedIn?: boolean }) {
  const { t, locale, setLocale } = useI18n();
  const next = locale === 'en' ? 'ur' : 'en';
  return <Button look="plain" lang={next} onClick={() => setLocale(next, signedIn)}>{t('lang.other')}</Button>;
}
export function Chevron({ back }: { back?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="flip size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={back ? 'M10 3 5 8l5 5' : 'm6 3 5 5-5 5'} />
    </svg>
  );
}

/** Narrow page used by sign-in and other single-task screens. */
export function Focused({ title, lead, children, signedIn }: { title: string; lead?: ReactNode; children: ReactNode; signedIn?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <Shopfront bar={<><Link href="/" className="text-lg font-semibold">{BRAND}</Link><LanguageSwitch signedIn={signedIn} /></>} />
      <main id="main" className="mx-auto my-auto w-full max-w-xl px-4 pb-10 pt-14 sm:px-5">
        <div className="glass rounded-[2rem] p-6 sm:p-9">
          <h1 className="text-3xl sm:text-4xl">{title}</h1>
          {lead && <p className="mt-2 text-soft">{lead}</p>}
          <div className="mt-7 empty:hidden">{children}</div>
        </div>
      </main>
    </div>
  );
}
