# Status

Last updated 31 December 2026.

## Built (phases 1 to 4, API and web)

| Area | Requirements | Notes |
| --- | --- | --- |
| Accounts | FR-AUTH-01, 02, 03 | Email only. Phone verification needs an SMS provider. |
| Tenancy | FR-TEN-01 | Row-level security in PostgreSQL behind the API checks. |
| Branches | FR-TEN-02 (partly) | The data model supports many. The API and screens use the first one. |
| Trial | FR-TRIAL-01 to 03, FR-SUB-05 (trial part) | Expiry is enforced on every request. Reminder emails are not built. |
| Services and staff | FR-SVC-01, FR-STAFF-01, 02 | |
| Booking | FR-BOOK-01 to 05 | Up to 8 services per appointment, each with its own staff member and price. Changing the services of an existing booking, and correcting a completed one, are not built. |
| Customers | FR-CRM-01, 02 | |
| Languages | FR-I18N-01 to 03 | |

## Not built

| Phase | What remains |
| --- | --- |
| 1 | Error tracking, metrics and tracing. Logs are structured. |
| 4 | Mobile booking screens |
| 5 | Live queue, realtime updates, attendance, commission |
| 6 | Payments, receipts, refunds, reports, notifications (in-app, email, SMS, WhatsApp) |
| 7 | Plans, subscriptions, invoices, payment providers |
| 8 | Super Admin portal, including the screen for trial extensions and suspension, and admin MFA |
| 9 | Android and iOS apps |
| 10 | Load and penetration tests, backup drill, legal pages, launch |

Rate limits are held in memory per API process. Move them to Redis before running more than one.

## Assumptions to confirm

The specification left these open. Each has a safe default that is easy to change.

1. **What counts as the same business for trial purposes.** Now: the salon phone number. It is not verified, so someone can use another number.
2. **Trial length.** Now: exactly 168 hours from opening the salon.
3. **After expiry.** Now: the owner can sign in, see status and export. Everything else is blocked, including viewing the calendar. Guests can still view and cancel existing bookings.
4. **Several services per appointment** was confirmed by the product owner on 31 December 2026. How it behaves is assumed:
   - Services run back to back in the order chosen, never at the same time.
   - One person does everything when possible. Otherwise the work is split, and each person is held only for their own part.
   - Clean-up time applies once after a person's last consecutive service, using the longest of them.
   - A customer can name a person only if that person does every chosen service. Reception can choose per service.
5. **Staff rights.** Staff see their own appointments without customer phone numbers, and may only start and complete a visit. When several people are involved, only the one doing the last service can complete it.
6. **Buffer time** may run into a break or past closing, but never into another booking.
7. **Opening hours end by midnight.** Late nights that run past 12 need a small extension.
8. **Changing shifts or opening hours** does not move bookings already made. Time off and leaving are refused while bookings exist.
9. **Booking defaults:** 15-minute steps, 60 minutes' notice, 60 days ahead, changes until 2 hours before, automatic confirmation. Owners can change all of them.

## Needs a person

Human approval is required by the specification for payment contracts, tax and legal text, security-sensitive changes, production migrations and app-store policy. Before launch, have someone review `packages/database/prisma/migrations`, `apps/api/src/common/guards.ts` and the Urdu text in `packages/i18n/src/ur.ts`.
