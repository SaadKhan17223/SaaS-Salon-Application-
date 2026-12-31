import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { z } from 'zod';
import { MANAGER_GRANTABLE, type Permission } from './access';
import { APPOINTMENT_STATUSES } from './appointments';

/** Returns the number in E.164, or null when it is not valid for the country. */
export function normalizePhone(input: string, country: string): string | null {
  const p = parsePhoneNumberFromString(input, country as CountryCode);
  return p?.isValid() ? p.number : null;
}

export function isTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz.includes('/') || tz === 'UTC';
  } catch {
    return false;
  }
}

const id = z.uuid();
const name = z.string().trim().min(1).max(120);
const phoneText = z.string().trim().min(4).max(30);
const email = z.email().trim().toLowerCase().max(254);
const locale = z.enum(['en', 'ur']);
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const isoDate = z.iso.date();
const instant = z.iso.datetime({ offset: true });

// ---------- Identity ----------
export const RegisterInput = z.object({ name, email, password: z.string().min(10).max(200), locale: locale.default('en') });
export const LoginInput = z.object({ email, password: z.string().min(1).max(200) });
export const VerifyEmailInput = z.object({ code: z.string().regex(/^\d{6}$/) });
export const ForgotPasswordInput = z.object({ email });
export const ResetPasswordInput = z.object({ token: z.string().min(20).max(200), password: z.string().min(10).max(200) });
export const UpdateMeInput = z.object({ name: name.optional(), locale: locale.optional() });

// ---------- Workspace ----------
export const CreateBusinessInput = z.object({
  name,
  type: z.enum(['BEAUTY_SALON', 'BARBER_SHOP']),
  country: z.string().regex(/^[A-Z]{2}$/),
  timezone: z.string().refine(isTimezone, 'invalid_timezone'),
  currency: z.string().regex(/^[A-Z]{3}$/),
  locale,
  phone: phoneText,
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(60),
  branch: z.object({ name, city: optionalText(80), address: optionalText(200) }),
});

export const UpdateBusinessInput = z
  .object({
    name,
    locale,
    autoConfirm: z.boolean(),
    slotStepMin: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
    minLeadMin: z.int().min(0).max(10080),
    maxAdvanceDays: z.int().min(1).max(365),
    cancelWindowMin: z.int().min(0).max(10080),
  })
  .partial();

export const Interval = z
  .object({ weekday: z.int().min(1).max(7), startMin: z.int().min(0).max(1439), endMin: z.int().min(1).max(1440) })
  .refine((v) => v.startMin < v.endMin, { message: 'end_before_start', path: ['endMin'] });
export type Interval = z.infer<typeof Interval>;

const intervals = z
  .array(Interval)
  .max(42)
  .refine(
    (list) => list.every((a, i) => list.every((b, j) => i === j || a.weekday !== b.weekday || a.endMin <= b.startMin || b.endMin <= a.startMin)),
    'intervals_overlap',
  );

export const SetHoursInput = z.object({ hours: intervals });
export const HolidayInput = z.object({ date: isoDate, name });

export const InviteInput = z
  .object({
    email,
    role: z.enum(['MANAGER', 'RECEPTIONIST', 'STAFF']),
    permissions: z.array(z.enum(MANAGER_GRANTABLE as [Permission, ...Permission[]])).default([]),
    staffId: id.nullish(),
  })
  .refine((v) => v.role !== 'STAFF' || v.staffId, { message: 'staff_profile_required', path: ['staffId'] });
export const AcceptInviteInput = z.object({ token: z.string().min(20).max(200) });
export const UpdateMemberInput = z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(300) });

// ---------- Catalogue ----------
export const CategoryInput = z.object({ name, nameUr: optionalText(120) });
export const ServiceInput = z.object({
  name,
  nameUr: optionalText(120),
  description: optionalText(500),
  categoryId: id.nullish(),
  durationMin: z.int().min(5).max(720),
  bufferMin: z.int().min(0).max(240).default(0),
  priceMinor: z.int().min(0).max(2_000_000_000),
  visible: z.boolean().default(true),
  active: z.boolean().default(true),
  staffIds: z.array(id).max(200).optional(),
});

// ---------- Staff ----------
export const StaffInput = z.object({
  name,
  title: optionalText(80),
  active: z.boolean().default(true),
  serviceIds: z.array(id).max(500).optional(),
});
export const ScheduleInput = z.object({ shifts: intervals, breaks: intervals });
export const LeaveInput = z
  .object({ startsAt: instant, endsAt: instant, reason: optionalText(200) })
  .refine((v) => new Date(v.startsAt) < new Date(v.endsAt), { message: 'end_before_start', path: ['endsAt'] });

// ---------- Customers ----------
export const CustomerInput = z.object({
  name,
  phone: phoneText.nullish(),
  email: email.nullish(),
  /** Set after the user has seen the duplicate warning and still wants a new profile. */
  allowDuplicate: z.boolean().default(false),
});
export const NoteInput = z.object({ body: z.string().trim().min(1).max(2000) });
export const ConsentInput = z.object({ channel: z.enum(['EMAIL', 'SMS', 'WHATSAPP']), granted: z.boolean() });

// ---------- Appointments ----------
export const MAX_SERVICES = 8;
const chosen = z.object({
  serviceId: id,
  /** Leave out to assign anyone available. */
  staffId: id.nullish(),
});
export type ChosenService = z.output<typeof chosen>;
/** In the order they will be done. */
const services = z
  .array(chosen)
  .min(1)
  .max(MAX_SERVICES)
  .refine((l) => new Set(l.map((s) => s.serviceId)).size === l.length, 'service_repeated');

/** Query form of a service list: "serviceId:staffId,serviceId". The staff part is optional. */
export const servicesParam = (list: ChosenService[]): string => list.map((s) => (s.staffId ? `${s.serviceId}:${s.staffId}` : s.serviceId)).join(',');
export const AvailabilityQuery = z.object({
  services: z
    .string()
    .max(1000)
    .transform((v): ChosenService[] => v.split(',').map((p) => ({ serviceId: p.split(':')[0] ?? '', staffId: p.split(':')[1] || null })))
    .pipe(services),
  date: isoDate,
});
export const MoveAvailabilityQuery = z.object({
  date: isoDate,
  /** One entry per service in order: a staff ID, or "any". Leave out to keep the same people. */
  staff: z.string().max(400).transform((v) => v.split(',').map((x) => (x === 'any' ? null : x))).pipe(z.array(id.nullable())).optional(),
});
export const CreateAppointmentInput = z.object({
  customerId: id,
  services,
  startsAt: instant,
  notes: optionalText(500),
});
export const WalkInInput = CreateAppointmentInput.omit({ startsAt: true });
// ---------- Queue ----------
export const QueueAddInput = z.object({ customerId: id, services, notes: optionalText(500) });
const why = z.string().trim().min(3).max(300);
export const QueueActionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), staffId: id.nullish() }),
  z.object({ action: z.literal('assign'), staffId: id.nullable(), reason: why }),
  z.object({ action: z.literal('pause'), reason: why }),
  z.object({ action: z.literal('resume') }),
  z.object({ action: z.literal('remove'), reason: why }),
  /** Moves to the front of the line. */
  z.object({ action: z.literal('first'), reason: why }),
]);

// ---------- Attendance and commission ----------
export const DateRangeQuery = z.object({ from: isoDate, to: isoDate });
export const ClockInput = z.object({ staffId: id.nullish(), action: z.enum(['in', 'out']) });
export const CommissionRuleInput = z
  .object({ staffId: id.nullable(), serviceId: id.nullable(), kind: z.enum(['PERCENT', 'FIXED']), value: z.int().min(0).max(2_000_000_000) })
  .refine((r) => r.kind !== 'PERCENT' || r.value <= 10000, { message: 'over_100_percent', path: ['value'] })
  .refine((r) => !r.serviceId || r.staffId, { message: 'staff_required', path: ['staffId'] });
export const CommissionAdjustInput = z.object({ staffId: id, amountMinor: z.int().min(-2_000_000_000).max(2_000_000_000).refine((n) => n !== 0, 'zero'), reason: why });

export const StatusInput = z
  .object({ status: z.enum(APPOINTMENT_STATUSES), reason: optionalText(300) });
export const RescheduleInput = z.object({
  startsAt: instant,
  /** One entry per service in order; null means anyone. Leave out to keep the same people. */
  staff: z.array(id.nullable()).max(MAX_SERVICES).optional(),
  reason: optionalText(300),
});
export const ListAppointmentsQuery = z.object({
  from: isoDate,
  to: isoDate,
  staffId: id.optional(),
  status: z.enum(APPOINTMENT_STATUSES).optional(),
});

// ---------- Public booking ----------
export const PublicBookingInput = z.object({
  services,
  startsAt: instant,
  name,
  phone: phoneText,
  email: email.nullish(),
  notes: optionalText(500),
});
export const PublicCancelInput = z.object({ reason: optionalText(300) });
export const PublicRescheduleInput = z.object({ startsAt: instant });
