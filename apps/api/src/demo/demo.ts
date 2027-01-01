import { DateTime } from 'luxon';
import { commissionAmount, findCommissionRule } from '@salon/contracts';
import type { AppointmentStatus } from '@salon/database';
import type { Tx } from '../common/db';

interface Demo {
  email: string; owner: string; slug: string; name: string; type: 'BEAUTY_SALON' | 'BARBER_SHOP'; country: string; timezone: string; currency: string;
  locale: string; phone: string; city: string; address: string;
  staff: [name: string, title: string][];
  services: [category: string, categoryUr: string, name: string, nameUr: string, minutes: number, buffer: number, price: number, staff: number[]][];
  customers: [name: string, phone: string][];
  /** day offset, hour, minute, [service, staff] pairs in order, customer, status */
  bookings: [number, number, number, [number, number][], number, AppointmentStatus][];
}

/** Demo salons: one in Lahore, one in London. */
const demos: Demo[] = [
  {
    email: 'owner@lahore.example', owner: 'Nadia Hussain', slug: 'demo-lahore', name: 'Gulmohar Salon', type: 'BEAUTY_SALON', country: 'PK', timezone: 'Asia/Karachi',
    currency: 'PKR', locale: 'ur', phone: '+923001112233', city: 'Lahore', address: 'MM Alam Road, Gulberg III',
    staff: [['Hina Aslam', 'Senior stylist'], ['Sana Tariq', 'Beautician'], ['Bilal Ahmed', 'Barber']],
    services: [
      ['Hair', 'بال', 'Cut and blow-dry', 'کٹ اور بلو ڈرائی', 60, 0, 250000, [0]],
      ['Hair', 'بال', 'Hair colour', 'بالوں کا رنگ', 120, 15, 850000, [0]],
      ['Hair', 'بال', 'Men’s haircut', 'مردانہ ہیئر کٹ', 30, 0, 80000, [0, 2]],
      ['Face', 'چہرہ', 'Facial', 'فیشل', 60, 10, 350000, [1]],
      ['Face', 'چہرہ', 'Party make-up', 'پارٹی میک اپ', 90, 0, 1200000, [1]],
      ['Face', 'چہرہ', 'Beard trim', 'داڑھی ٹرم', 15, 5, 50000, [2]],
    ],
    customers: [['Mahnoor Ali', '+923214440001'], ['زارا خان', '+923214440002'], ['Amna Rashid', '+923214440003'], ['Rabia Saleem', '+923214440004'], ['Usman Ghani', '+923214440005'], ['حمزہ ملک', '+923214440006'], ['Ali Raza', '+923214440007']],
    bookings: [
      [0, 10, 0, [[0, 0]], 0, 'COMPLETED'], [0, 12, 0, [[1, 0]], 1, 'IN_PROGRESS'], [0, 11, 0, [[3, 1]], 2, 'COMPLETED'], [0, 14, 0, [[4, 1]], 3, 'CONFIRMED'],
      [0, 10, 30, [[5, 2]], 4, 'COMPLETED'], [0, 12, 30, [[2, 2]], 5, 'CHECKED_IN'], [0, 14, 30, [[2, 2]], 6, 'PENDING_CONFIRMATION'], [0, 16, 0, [[0, 0]], 2, 'CANCELLED'],
      [1, 11, 0, [[0, 0]], 3, 'CONFIRMED'], [1, 13, 0, [[3, 1], [0, 0]], 0, 'CONFIRMED'], [1, 12, 0, [[2, 2]], 4, 'CONFIRMED'],
    ],
  },
  {
    email: 'owner@london.example', owner: 'Marcus Reid', slug: 'demo-london', name: 'Reid & Sons', type: 'BARBER_SHOP', country: 'GB', timezone: 'Europe/London',
    currency: 'GBP', locale: 'en', phone: '+442079460123', city: 'London', address: '14 Exmouth Market',
    staff: [['Marcus Reid', 'Barber'], ['Theo Banks', 'Barber']],
    services: [['Cuts', 'کٹ', 'Skin fade', 'سکن فیڈ', 45, 5, 2850, [0, 1]], ['Cuts', 'کٹ', 'Hot towel shave', 'ہاٹ ٹاول شیو', 30, 5, 2200, [0]]],
    customers: [['Daniel Okafor', '+447700900101'], ['Sam Whitlock', '+447700900102']],
    bookings: [[0, 10, 0, [[0, 0]], 0, 'COMPLETED'], [1, 11, 0, [[1, 0]], 1, 'CONFIRMED']],
  },
];

async function create(db: Tx, d: Demo, passwordHash: string) {
  const now = new Date();
  const user = await db.user.create({ data: { email: d.email, name: d.owner, passwordHash, emailVerifiedAt: now, locale: d.locale } });
  const { id: businessId } = await db.business.create({
    data: { slug: d.slug, name: d.name, type: d.type, country: d.country, timezone: d.timezone, currency: d.currency, locale: d.locale, phone: d.phone, status: 'ACTIVE', activatedAt: now, memberships: { create: { userId: user.id, role: 'OWNER' } } },
  });
  await db.trial.create({ data: { businessId, identityKey: `demo:${d.slug}`, startedAt: now, expiresAt: new Date(now.getTime() + 365 * 86_400_000) } });
  const branch = await db.branch.create({ data: { businessId, name: d.city, city: d.city, address: d.address, phone: d.phone, timezone: d.timezone } });
  const week = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ businessId, weekday, startMin: 540, endMin: 1440 }));
  await db.businessHour.createMany({ data: week.map((h) => ({ ...h, branchId: branch.id })) });

  const staff: { id: string }[] = [];
  for (const [name, title] of d.staff) staff.push(await db.staffProfile.create({ data: { businessId, branchId: branch.id, name, title } }));
  await db.staffShift.createMany({ data: staff.flatMap((s) => week.map((h) => ({ ...h, staffId: s.id }))) });
  await db.staffBreak.createMany({ data: staff.flatMap((s) => week.map(({ weekday }) => ({ businessId, staffId: s.id, weekday, startMin: 1020, endMin: 1050 }))) });

  const services: { id: string; name: string; priceMinor: number; durationMin: number; bufferMin: number }[] = [];
  for (const [category, nameUrCat, name, nameUr, durationMin, bufferMin, priceMinor, who] of d.services) {
    const c = await db.serviceCategory.upsert({ where: { businessId_name: { businessId, name: category } }, create: { businessId, name: category, nameUr: nameUrCat }, update: {} });
    const s = await db.service.create({ data: { businessId, categoryId: c.id, name, nameUr, durationMin, bufferMin, priceMinor, currency: d.currency } });
    await db.staffService.createMany({ data: who.map((i) => ({ businessId, serviceId: s.id, staffId: staff[i]!.id })) });
    services.push(s);
  }
  await db.customer.createMany({ data: d.customers.map(([name, phone]) => ({ businessId, name, phone })) });

  // 40% for everyone, 50% for the first person, and a fixed amount for one service.
  await db.commissionRule.createMany({
    data: [
      { businessId, staffId: null, serviceId: null, kind: 'PERCENT', value: 4000 },
      { businessId, staffId: staff[0]!.id, serviceId: null, kind: 'PERCENT', value: 5000 },
      ...d.services.flatMap((s, i) => (s[2] === 'Party make-up' ? [{ businessId, staffId: staff[1]!.id, serviceId: services[i]!.id, kind: 'FIXED' as const, value: 400000 }] : [])),
    ],
  });
}

/** Bookings for today and tomorrow, plus people waiting, so the demo never looks empty. */
async function fillDays(db: Tx, d: Demo) {
  const b = await db.business.findUniqueOrThrow({ where: { slug: d.slug } });
  const businessId = b.id;
  const today = DateTime.now().setZone(d.timezone).startOf('day');
  const has = (day: DateTime) => db.appointment.count({ where: { businessId, reference: { startsWith: 'D' }, startsAt: { gte: day.toJSDate(), lt: day.plus({ days: 1 }).toJSDate() } } });
  const filled = [await has(today), await has(today.plus({ days: 1 }))];
  if (filled[0]) return;

  const branch = await db.branch.findFirstOrThrow({ where: { businessId } });
  const byName = async <T extends { name: string }>(rows: Promise<T[]>, names: string[]) => {
    const all = await rows;
    return names.map((n) => all.find((r) => r.name === n));
  };
  const staff = await byName(db.staffProfile.findMany({ where: { businessId } }), d.staff.map((x) => x[0]));
  const services = await byName(db.service.findMany({ where: { businessId } }), d.services.map((x) => x[2]));
  const customers = await byName(db.customer.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' } }), d.customers.map((x) => x[0]));
  const rules = await db.commissionRule.findMany({ where: { businessId } });

  for (const [i, [offset, hour, minute, items, cu, status]] of d.bookings.entries()) {
    if (filled[offset]) continue;
    const startsAt = today.plus({ days: offset }).set({ hour, minute });
    let at = startsAt;
    const lines = items.flatMap(([si, st], position) => {
      const [s, p] = [services[si], staff[st]];
      if (!s || !p) return [];
      const from = at;
      at = from.plus({ minutes: s.durationMin });
      return [{ businessId, position, serviceId: s.id, serviceName: s.name, priceMinor: s.priceMinor, bufferMin: s.bufferMin, staffId: p.id, startsAt: from.toJSDate(), endsAt: at.toJSDate(), blockedUntil: at.plus({ minutes: s.bufferMin }).toJSDate() }];
    });
    const customer = customers[cu];
    if (!customer || lines.length < items.length) continue; // A visitor renamed something. Leave it out.
    const clash = await db.appointmentService.count({ where: { businessId, active: true, OR: lines.map((l) => ({ staffId: l.staffId, startsAt: { lt: l.blockedUntil }, blockedUntil: { gt: l.startsAt } })) } });
    if (clash) continue;
    const a = await db.appointment.create({
      data: {
        businessId, branchId: branch.id, customerId: customer.id, reference: `D${startsAt.toFormat('yyMMdd')}${i + 10}`, source: i % 2 ? 'ONLINE' : 'FRONT_DESK', status,
        startsAt: startsAt.toJSDate(), endsAt: at.toJSDate(), priceMinor: lines.reduce((n, l) => n + l.priceMinor, 0), currency: d.currency,
      },
    });
    const saved = await db.appointmentService.createManyAndReturn({ data: lines.map((l) => ({ ...l, appointmentId: a.id })) });
    await db.appointmentEvent.create({ data: { businessId, appointmentId: a.id, type: 'created', toStatus: status, actorKind: 'SYSTEM', actorName: 'Demo data' } });
    if (status !== 'COMPLETED') continue;
    const owner = await db.membership.findFirstOrThrow({ where: { businessId, role: 'OWNER' }, include: { user: true } });
    await db.salonPayment.create({ data: { businessId, appointmentId: a.id, method: i % 2 ? 'CARD' : 'CASH', amountMinor: a.priceMinor, currency: d.currency, actorId: owner.userId, actorName: owner.user.name } });
    await db.commissionEntry.createMany({
      data: saved.flatMap((s) => {
        const r = findCommissionRule(rules, s.staffId, s.serviceId);
        return r ? [{ businessId, staffId: s.staffId, appointmentServiceId: s.id, type: 'EARNED' as const, amountMinor: commissionAmount(r.rule, s.priceMinor), currency: d.currency, basis: b.commissionBasis, basisMinor: s.priceMinor, ruleKind: r.rule.kind, ruleValue: r.rule.value, ruleLevel: r.level }] : [];
      }),
    });
  }

  const date = new Date(`${today.toISODate()}T00:00:00Z`);
  if (await db.queueEntry.count({ where: { businessId, date } })) return;
  const waiting = [customers.at(-1), customers.at(-2)].filter((c) => !!c);
  const quick = services.filter((s) => !!s).slice(-2);
  for (const [i, c] of waiting.entries()) {
    const e = await db.queueEntry.create({ data: { businessId, branchId: branch.id, date, number: i + 1, position: i + 1, customerId: c.id, serviceIds: [quick[i % quick.length]!.id] } });
    await db.queueEvent.create({ data: { businessId, entryId: e.id, type: 'added', actorName: 'Demo data' } });
  }
}

export const DEMO_USERS = { owner: 'owner@lahore.example', reception: 'desk@lahore.example', staff: 'staff@lahore.example', barber: 'owner@london.example' } as const;

/** A receptionist and a staff member for the Lahore salon. Repairs them if a visitor removed their access. */
async function addTeam(tx: Tx, passwordHash: string) {
  const { id: businessId } = await tx.business.findUniqueOrThrow({ where: { slug: 'demo-lahore' }, select: { id: true } });
  const member = async (email: string, name: string, role: 'RECEPTIONIST' | 'STAFF') => {
    const user = await tx.user.upsert({ where: { email }, create: { email, name, passwordHash, emailVerifiedAt: new Date(), locale: 'en' }, update: {} });
    return tx.membership.upsert({ where: { businessId_userId: { businessId, userId: user.id } }, create: { businessId, userId: user.id, role }, update: { role, active: true } });
  };
  await member(DEMO_USERS.reception, 'Ayesha Noor', 'RECEPTIONIST');
  const staff = await member(DEMO_USERS.staff, 'Hina Aslam', 'STAFF');
  if (await tx.staffProfile.findFirst({ where: { businessId, membershipId: staff.id, active: true } })) return;
  await tx.staffProfile.updateMany({ where: { businessId, membershipId: staff.id }, data: { membershipId: null } });
  const free = await tx.staffProfile.findFirst({ where: { businessId, membershipId: null, active: true }, orderBy: { createdAt: 'asc' } });
  if (free) await tx.staffProfile.update({ where: { id: free.id }, data: { membershipId: staff.id } });
}

/** Creates the demo salons if missing, and gives them bookings for today. Safe to repeat. */
export async function prepareDemo(tx: Tx, passwordHash: string): Promise<{ slug: string; email: string }[]> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('demo', 0))`;
  for (const d of demos) {
    if (!(await tx.business.findUnique({ where: { slug: d.slug } }))) await create(tx, d, passwordHash);
    await fillDays(tx, d);
  }
  await addTeam(tx, passwordHash);
  if (!(await tx.plan.count())) {
    // Placeholder prices, so the subscription screens can be tried. Real plans are set by an administrator.
    for (const [i, [name, nameUr, maxStaff, maxBookingsMonth, pkr, gbp]] of ([['Sample small', 'نمونہ: چھوٹا', 5, 300, 250000, 1500], ['Sample large', 'نمونہ: بڑا', null, null, 600000, 3500]] as const).entries()) {
      await tx.plan.create({
        data: {
          name, nameUr, status: 'ACTIVE', sortOrder: i,
          versions: { create: ([['PKR', pkr], ['GBP', gbp]] as const).flatMap(([currency, price]) => [{ interval: 'MONTH' as const, currency, priceMinor: price, maxStaff, maxBookingsMonth }, { interval: 'YEAR' as const, currency, priceMinor: price * 10, maxStaff, maxBookingsMonth }]) },
        },
      });
    }
  }
  return demos.map(({ slug, email }) => ({ slug, email }));
}
