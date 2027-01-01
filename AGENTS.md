# Rules for anyone changing this code

Read `docs/SPEC.md` for requirements and `docs/STATUS.md` for what exists. Do not invent product rules: add an open question to `docs/STATUS.md`. Stop for human approval on payment contracts, legal or tax decisions, security-sensitive changes, production migrations and store-policy interpretation.

## Tenancy
- Touch tenant tables only inside `db.tenant(businessId, tx => ...)`. It switches PostgreSQL to `salon_app` with the business set.
- Take `businessId` from `@Ws()`, never from a body or query. Filter by it anyway; the policy is the second lock.
- Foreign keys between tenant tables include `business_id`.
- A new tenant table: enable RLS, add the `tenant` policy and grants in the migration, as in `20261231000100`.
- `@Can` is required on workspace routes. `@During` defaults to `operate`; use `always` only for status, billing, support and export.
- Hosted databases may offer their own web access (Neon Data API, Supabase). It stays closed: every table has RLS and no grants to those roles.

## Booking
- `scheduling/availability.ts` is pure. Keep the clock and database out of it.
- Weekly rules are local wall-clock minutes; everything stored is UTC. Use the branch time zone, never the server's.
- An `Appointment` is the visit. Each `AppointmentService` holds one service, its staff member, time and price. Staff time, prices and future commission belong to the service rows.
- `ACTIVE_STATUSES` must match `is_active_status()` in the database, which decides what `appointments_no_overlap` covers. Change both together.
- Bookings of one salon take turns (`takeTurn`). Without it a rush for one slot deadlocks for up to a minute.
- Never remove the constraint or the retry in `AppointmentsService.book`. The availability check alone loses races.
- Status changes go through `setStatus`, which writes the event.

## Trials and subscriptions
- `Entitlements` is the only place that decides access. Never add a second check elsewhere.
- `trials` and other history tables reject updates in the database. An extension is a new `trial_adjustments` row.
- Keep SaaS billing tables separate from salon customer payments. Salons can read their billing rows but never write them.
- Plan prices never change in place: add a `PlanVersion`. A paid invoice, not a button, extends a subscription.

## Payments
- `salon_payments` and `refunds` are append-only. Every write needs an `Idempotency-Key`, locks the appointment and calls `settle`, the only place that creates automatic commission.
- Reports are computed from payments and appointments. Do not store totals.

## Queue and commission
- A queue entry becomes an appointment when started. Staff time and commission always come from the appointment.
- Live messages never carry data. Add a `notify_salon` trigger to a table whose changes should refresh screens.
- `commission_entries` is append-only. Correct it with an `ADJUSTMENT` row and a reason.

## Deployment
- `/demo` (only with `DEMO_MODE=1`) opens the demo salons as owner, receptionist, staff or barber shop owner.
- While `DEMO_MODE=1` and no `MAIL_DRIVER=smtp`, sign-up codes and invitation links appear on screen (`mailOnScreen`). Approved by the product owner for testing only. Never show password resets.
- `BILLING_SANDBOX=1` lets anyone mark a plan as paid. Preview only.
- `vercel.json` runs the web app and API as two services in one project. `MIGRATE_ON_DEPLOY=1` and `DEMO_MODE=1` are for the preview, never for real customers.

## Money and text
- Integer minor units plus currency code. Parse and format with `parseMoney` and `formatMoney`.
- All interface text lives in `packages/i18n`, in both languages. Errors are keyed `error.<API code>`. The one exception is `/admin`, the platform team's own tool, which is English only.
- Use logical CSS (`ms-`, `pe-`, `start-`, `text-start`). Wrap names in `<bdi>` and phone numbers or codes in `<Ltr>`. Check every screen in Urdu.

## Look and feel
- Simple first. Five places only: Today, Calendar, Customers, Money, Salon. A new feature joins one of them; it does not get its own menu item.
- Each screen has one main button, and each row at most one: the next step for that person. Rare choices go in `<More>` or the details window. Forms open when asked for.
- Never leave a disabled button unexplained. Its label says what is missing.
- `NewVisit` is the only way to add a visit and `Checkout` the only way to take money.
- Direction: the shopfront. A painted petrol sign, a striped marigold awning, and frosted glass in the window below. `Shopfront` puts it on every public page; inside the app the same petrol is the sidebar and the phone header. Every colour is set in `apps/web/src/app/globals.css`; never write a colour value anywhere else.
- Marigold is for money and for finishing a visit, and for the main button on petrol. People get an `Avatar`.
- `.glass` (real blur) is for the few surfaces that float: menus, dialogs, the bottom bar, one hero panel. Lists and tables use `.pane`, which stays fast on inexpensive phones.
- Never put a `position: fixed` element inside `.glass`; the blur traps it.
- Gold means work in progress. Solid brand colour means the current page or the main action.

## Schema changes
- `migrate:new` creates a migration without applying it. Read the SQL: Prisma does not know about the policies, triggers and exclusion constraint, and must not drop them.
