import { hash } from '@node-rs/argon2';
import { DateTime } from 'luxon';
import { PrismaClient, type AppointmentStatus } from '@salon/database';

/** Demo workspaces for local development: a Lahore salon and a London barber. */
const PASSWORD = 'demo-password-123';
const db = new PrismaClient();

interface Demo {
  email: string; owner: string; slug: string; name: string; type: 'BEAUTY_SALON' | 'BARBER_SHOP'; country: string; timezone: string; currency: string;
  locale: string; phone: string; city: string; address: string;
  staff: [name: string, title: string][];
  services: [category: string, categoryUr: string, name: string, nameUr: string, minutes: number, buffer: number, price: number, staff: number[]][];
  customers: [name: string, phone: string][];
  /** day offset, hour, minute, [service, staff] pairs in order, customer, status */
  bookings: [number, number, number, [number, number][], number, AppointmentStatus][];
}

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

async function add(d: Demo, passwordHash: string) {
  if (await db.business.findUnique({ where: { slug: d.slug } })) return console.log(`${d.slug} already exists, left unchanged`);
  const now = new Date();
  const user = await db.user.create({ data: { email: d.email, name: d.owner, passwordHash, emailVerifiedAt: now, locale: d.locale } });
  const { id: businessId } = await db.business.create({
    data: { slug: d.slug, name: d.name, type: d.type, country: d.country, timezone: d.timezone, currency: d.currency, locale: d.locale, phone: d.phone, status: 'ACTIVE', activatedAt: now, memberships: { create: { userId: user.id, role: 'OWNER' } } },
  });
  await db.trial.create({ data: { businessId, identityKey: `demo:${d.slug}`, startedAt: now, expiresAt: new Date(now.getTime() + 7 * 86_400_000) } });
  const branch = await db.branch.create({ data: { businessId, name: d.city, city: d.city, address: d.address, phone: d.phone, timezone: d.timezone } });
  const week = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ businessId, weekday, startMin: 600, endMin: 1200 }));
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
  const customers = await Promise.all(d.customers.map(([name, phone]) => db.customer.create({ data: { businessId, name, phone } })));

  for (const [i, [offset, hour, minute, items, cu, status]] of d.bookings.entries()) {
    const startsAt = DateTime.now().setZone(d.timezone).startOf('day').plus({ days: offset }).set({ hour, minute });
    let at = startsAt;
    const lines = items.map(([si, st], position) => {
      const s = services[si]!;
      const from = at;
      at = from.plus({ minutes: s.durationMin });
      return {
        businessId, position, serviceId: s.id, serviceName: s.name, priceMinor: s.priceMinor, bufferMin: s.bufferMin, staffId: staff[st]!.id,
        startsAt: from.toJSDate(), endsAt: at.toJSDate(), blockedUntil: at.plus({ minutes: s.bufferMin }).toJSDate(),
      };
    });
    const a = await db.appointment.create({
      data: {
        businessId, branchId: branch.id, customerId: customers[cu]!.id, reference: `DEMO${i + 10}`, source: i % 2 ? 'ONLINE' : 'FRONT_DESK', status,
        startsAt: startsAt.toJSDate(), endsAt: at.toJSDate(), priceMinor: lines.reduce((n, l) => n + l.priceMinor, 0), currency: d.currency,
      },
    });
    await db.appointmentService.createMany({ data: lines.map((l) => ({ ...l, appointmentId: a.id })) });
    await db.appointmentEvent.create({ data: { businessId, appointmentId: a.id, type: 'created', toStatus: status, actorKind: 'SYSTEM', actorName: 'Demo data' } });
  }
  console.log(`${d.name}: sign in as ${d.email} / ${PASSWORD}, book at /b/${d.slug}`);
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data has a public password and must never reach production');
  const passwordHash = await hash(PASSWORD);
  for (const d of demos) await add(d, passwordHash);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
