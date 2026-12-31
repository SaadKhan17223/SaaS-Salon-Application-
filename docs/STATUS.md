# Status

Last updated 1 January 2027.

## Built (phases 1 to 8, API and web)

| Area | Requirements | Notes |
| --- | --- | --- |
| Accounts | FR-AUTH-01, 02, 03 | Email only. Phone verification needs an SMS provider. |
| Tenancy | FR-TEN-01 | Row-level security in PostgreSQL behind the API checks. |
| Branches | FR-TEN-02 (partly) | The data model supports many. The API and screens use the first one. |
| Trial | FR-TRIAL-01 to 03, FR-SUB-05 (trial part) | Expiry is enforced on every request. Notices go out 3 days and 1 day before, and at the end. |
| Services and staff | FR-SVC-01, FR-STAFF-01, 02 | |
| Booking | FR-BOOK-01 to 05 | Up to 8 services per appointment, each with its own staff member and price. Changing the services of an existing booking, and correcting a completed one, are not built. |
| Customers | FR-CRM-01, 02 | |
| Live queue | FR-QUEUE-01 to 03 | Numbers restart each local day. Customers follow their place from a private link. |
| Live updates | FR-QUEUE-02 | Server-sent events, carried between servers by PostgreSQL. See the note below. |
| Commission | FR-COM-01, 02 | Earned when a visit is completed and fully paid. Refunds take back their share. |
| Attendance | Basic clock in and out | |
| Payments | Phase 6 | Split payments, discounts, refunds and a private receipt link. Money is recorded, not collected: no card terminal or wallet is connected. |
| Reports | Phase 6 | On screen and as CSV. PDF is through the browser's print. |
| Notifications | Phase 6 | In the app and by email. Customers choose email reminders when booking. |
| Subscriptions | Phase 7 | Versioned plans, limits, invoices, renewal, grace, cancellation. Bank transfer confirmed by an administrator, plus a test provider. |
| Platform admin | Phase 8 | `/admin`, with authenticator codes, four roles, reasons and an audit log. English only. |
| Languages | FR-I18N-01 to 03 | |

## Not built

| Phase | What remains |
| --- | --- |
| 1 | Error tracking, metrics and tracing. Logs are structured. |
| 4 | Mobile booking screens |
| 5 | Alert when a customer's turn is near, closing a commission period |
| 6 | SMS and WhatsApp, salon tax on receipts |
| 7 | A real online payment provider, coupons, tax on invoices |
| 8 | Support tickets, recovery codes for a lost authenticator (another super admin adds a new account) |
| 9 | Android and iOS apps |
| 10 | Load and penetration tests, backup drill, legal pages, launch |

Live updates use server-sent events, not Socket.IO as the specification recommends. They only say "something changed", and screens then load the current state, so a one-way stream is enough and needs no Redis. The specification's rule about reconnecting is kept.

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
7. **Commission on discounts and refunds** was confirmed by the product owner on 31 December 2026: worked out before discount by default, and taken back in proportion to refunds. Owners can change both in settings.
8. **Commission levels** follow the functional design: service and person, then person, then everyone. FR-COM-01 also mentions a service-only level, which the precedence list leaves out, so it is not offered.
9. **A visit is commissionable when completed and fully paid.** Commission earned before payments existed is kept, and not earned twice.
10. **A queue entry** names one person or anyone. Starting it needs someone free for the whole visit, so it never runs into a booking.
11. **Staff** may start waiting customers who asked for them or for anyone, and always as themselves.
12. **Opening hours end by midnight.** Late nights that run past 12 need a small extension.
13. **Changing shifts or opening hours** does not move bookings already made. Time off and leaving are refused while bookings exist.
14. **Booking defaults:** 15-minute steps, 60 minutes' notice, 60 days ahead, changes until 2 hours before, automatic confirmation. Owners can change all of them.

15. **Renewals.** Now: an invoice is made before the period ends, and a salon can keep working 7 days after it. Administrators can change the days.
16. **Changing plan** by paying starts after the current paid time. An administrator's change applies at once.
17. **Plan limits** count active staff and bookings made in the calendar month. Trials have no limits.
18. **Plan prices** in the preview are samples. Real ones are for the product owner.

19. **Starting a visit** from the Today screen also records that the customer arrived. Reception can still mark someone as arrived and waiting.
20. **Finished but unpaid visits** stay on the Today screen for 7 days.

## Needs a person

Human approval is required by the specification for payment contracts, tax and legal text, security-sensitive changes, production migrations and app-store policy. Before launch, have someone review `packages/database/prisma/migrations`, `apps/api/src/common/guards.ts` and the Urdu text in `packages/i18n/src/ur.ts`.
