**PRODUCT REQUIREMENTS & IMPLEMENTATION BLUEPRINT**

**Salon & Barber Shop SaaS**

*SRS • FSD • Technical Architecture • Implementation Plan*

Version 1.0 \| Baseline decisions finalized: 31 December 2026

Product type: Multi-tenant subscription SaaS for beauty salons and barber shops \| Markets: Pakistan + International

# Document control and product decisions

  ------------------------------------------------------------------------------------------------------------------------
  **Decision**                        **Finalized requirement**
  ----------------------------------- ------------------------------------------------------------------------------------
  Market                              Pakistan-first launch with international availability and localization

  Platforms                           Responsive web application, Android app and iOS app

  Business types                      Beauty salons and barber shops; configurable services and workflows

  Languages                           English and Urdu at launch; RTL support for Urdu

  Trial                               7 calendar days, no card required; starts when the salon workspace is activated

  Billing                             Monthly and yearly subscription plans

  Branding                            Create a new independent product brand; name and visual identity to be finalized

  Architecture                        Multi-tenant SaaS with isolated salon workspaces and separate platform Super Admin

  Mobile recommendation               React Native + Expo for iOS/Android; Next.js for web

  Backend recommendation              NestJS modular monolith, PostgreSQL, Prisma, Redis and background workers
  ------------------------------------------------------------------------------------------------------------------------

Status terminology: requirements marked MUST are release requirements; SHOULD are strongly recommended; LATER are post-MVP unless explicitly promoted.

# 1. Executive summary

Build a commercial SaaS operating system for salons and barber shops. It digitizes appointments, walk-ins, live queues, customer records, staff schedules, commissions, payments, and business reporting. The platform serves salon owners, receptionists, staff members, customers, and platform administrators.

The product has three principal experiences: (1) Salon workspace for owners/receptionists/staff, (2) customer booking experience, and (3) a separate global Super Admin portal. The same backend and business rules serve web, Android and iOS clients.

# 1.1 Product objectives

-   Reduce manual appointment and queue administration.

-   Give salon owners visibility into revenue, customer retention, staff performance and commissions.

-   Make it easy for customers to discover a salon through a shareable booking page and reserve a service.

-   Monetize the platform through configurable monthly and yearly SaaS subscriptions after a 7-day no-card trial.

-   Support Pakistan payment realities while keeping international payment providers replaceable.

-   Provide a polished, minimal, professional and accessible experience in English and Urdu.

# 1.2 Out of scope for initial release

-   Full payroll processing, tax filing and statutory accounting.

-   Marketplace commissions or public salon discovery marketplace unless separately approved.

-   Inventory procurement, supplier management and advanced stock accounting.

-   AI diagnosis, medical/skin advice or automated beauty recommendations.

-   Franchise-level consolidated accounting beyond basic multi-branch reporting.

# 2. Stakeholders, actors and permissions

  -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Actor**                          **Purpose**                                 **Default access**
  ---------------------------------- ------------------------------------------- ------------------------------------------------------------------------------------------------
  Customer                           Book and manage own appointments            Own profile, own bookings, own notifications

  Staff member                       Deliver services and manage assigned work   Own schedule, assigned appointments, own commission summary

  Receptionist                       Operate front desk                          Appointments, queue, customer lookup, check-in and payment recording; no subscription controls

  Salon owner                        Manage salon workspace                      All business data and settings for owned business

  Business manager (optional role)   Delegate operations                         Owner-configured subset of operational permissions

  Super Admin                        Operate SaaS platform                       Global platform controls according to admin role

  Finance Admin                      Platform billing operations                 Plans, invoices, payment reconciliation and subscription support

  Support Admin                      Customer support                            Limited business/user lookup and audited support actions
  -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

Authorization MUST be enforced by the API. Hiding a button in the client is not an authorization control. A user may belong to multiple businesses; the active business context must be explicit and validated on every request.

# 3. Software Requirements Specification (SRS)

# 3.1 Product interfaces

-   Public marketing website: product information, pricing, FAQs, legal pages and signup.

-   Salon web workspace: owner, receptionist and staff operational experience.

-   Customer booking web experience: public salon profile and booking flow.

-   Android and iOS apps: role-aware mobile experience; customer and salon staff flows as permitted by the release scope.

-   Super Admin portal: separate protected route/application and role boundary.

# 3.2 Functional requirements

  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **ID**                  **Priority**            **Requirement**
  ----------------------- ----------------------- --------------------------------------------------------------------------------------------------------------------------------------------------------
  FR-AUTH-01              MUST                    Users can register, sign in, sign out, verify email/phone where configured, and reset credentials.

  FR-AUTH-02              MUST                    Support secure session/token lifecycle, device/session revocation and rate limiting.

  FR-AUTH-03              MUST                    A salon owner can create a business workspace and invite staff by email/phone.

  FR-TEN-01               MUST                    Every salon-owned record is scoped to a business/tenant; cross-tenant access is denied by default.

  FR-TEN-02               MUST                    Support multiple branches per business as a plan-controlled capability, even if the MVP launches with one branch.

  FR-BOOK-01              MUST                    Customers and receptionists can create appointments against available services, staff, branch and time slots.

  FR-BOOK-02              MUST                    Availability calculation respects business hours, staff shifts, breaks, leave, service duration and existing bookings.

  FR-BOOK-03              MUST                    Prevent overlapping active appointments using transactional validation and database constraints where applicable.

  FR-BOOK-04              MUST                    Support confirm, check-in, in-progress, completed, cancelled and no-show statuses with audit history.

  FR-BOOK-05              MUST                    Support rescheduling, cancellation policies, booking notes and walk-in appointments.

  FR-QUEUE-01             MUST                    Receptionist can add walk-ins to a branch/day queue and assign a queue number.

  FR-QUEUE-02             MUST                    Queue status and estimated wait are updated in near real time for authorized users and relevant customers.

  FR-QUEUE-03             SHOULD                  Receptionist can reprioritize, pause, remove or reassign queue entries with a reason recorded.

  FR-CRM-01               MUST                    Maintain customer profile, contact details, appointment history, visit recency and customer notes.

  FR-CRM-02               MUST                    Search customers by name and phone; duplicate detection should warn before creating another profile.

  FR-SVC-01               MUST                    Owner can configure categories, services, descriptions, duration, price, availability and eligible staff.

  FR-STAFF-01             MUST                    Owner can create staff profiles, assign services, configure shifts, breaks, holidays and leave.

  FR-STAFF-02             MUST                    Staff can view own schedule and assigned appointments within permission limits.

  FR-COM-01               MUST                    Support percentage and fixed commission rules at business, staff or service level with clear precedence.

  FR-COM-02               MUST                    Commission is calculated once only for eligible completed/paid appointments and is reversible through audited adjustment entries.

  FR-PAY-01               MUST                    Record salon customer payments separately from SaaS subscription payments.

  FR-PAY-02               MUST                    Support cash and configurable digital payment methods; payment status and reconciliation reference are stored.

  FR-PAY-03               SHOULD                  Support split/partial payments, discounts, refunds and printable/shareable receipts.

  FR-REPORT-01            MUST                    Owner can view revenue, appointment, service, staff, commission and customer metrics by date range.

  FR-REPORT-02            SHOULD                  Export permitted reports to CSV and PDF.

  FR-NOT-01               MUST                    Generate in-app notifications for booking and operational events.

  FR-NOT-02               SHOULD                  Support email, SMS and WhatsApp through replaceable providers and consent-aware templates.

  FR-I18N-01              MUST                    Support English and Urdu translation resources and runtime language selection.

  FR-I18N-02              MUST                    Urdu layout is RTL, including navigation, forms, tables, calendars, icons where directional, and text alignment.

  FR-I18N-03              MUST                    Store timestamps in UTC and render in each business/user\'s configured timezone; format currency and dates by locale.

  FR-TRIAL-01             MUST                    New eligible business receives a seven-day trial without entering a payment card.

  FR-TRIAL-02             MUST                    Trial starts at workspace activation; store immutable started_at and expires_at timestamps.

  FR-TRIAL-03             MUST                    Trial eligibility is business-level, not user-level; creating additional employee accounts cannot reset the trial.

  FR-SUB-01               MUST                    Support configurable monthly and yearly plans, prices, currencies, feature entitlements and usage limits.

  FR-SUB-02               MUST                    Support trialing, active, past_due, grace_period, suspended, cancelled and expired states.

  FR-SUB-03               MUST                    After trial expiry without payment, restrict paid operational functions while retaining access to billing, invoices, export/support and upgrade flows.

  FR-SUB-04               MUST                    Support renewal, cancellation, failed payment, retry, grace period, refunds and provider webhook reconciliation.

  FR-SUB-05               MUST                    Subscription status is enforced by backend authorization/entitlement checks, never frontend-only logic.

  FR-ADMIN-01             MUST                    Super Admin can manage businesses, users, plans, subscriptions, trials, payment records and platform settings.

  FR-ADMIN-02             MUST                    Super Admin actions require role authorization, reason where appropriate, and audit logging.

  FR-ADMIN-03             SHOULD                  Support configurable platform roles: Super Admin, Operations, Finance and Support.

  FR-PLATFORM-01          MUST                    Web, Android and iOS use the same canonical backend and business rules.

  FR-PLATFORM-02          MUST                    Mobile app supports push notifications, deep links and secure session handling.

  FR-PLATFORM-03          MUST                    Billing flows comply with applicable Apple App Store and Google Play rules for the distribution model.
  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

# 3.3 Subscription and trial rules

1.  On successful business onboarding, create a trial record with started_at and expires_at = started_at + 7 calendar days in UTC. Define exact expiry semantics and show the salon-local time to the owner.

2.  No payment card is collected or required to activate the trial.

3.  Trial is granted once per eligible legal/business entity or verified business identity according to anti-abuse policy; do not rely solely on email address.

4.  Send configurable reminders (recommended: 3 days before, 1 day before, and at expiry). Notifications must respect locale and channel consent.

5.  At expiry, server-side entitlements move the business to expired/restricted unless a paid subscription is active.

6.  Provide a configurable grace period for renewal failures; distinguish payment retry grace from expired trial.

7.  Do not delete salon data on expiry. Retain it according to the published retention policy and allow owner billing access and data export.

8.  An admin extension must create an auditable trial adjustment; never silently rewrite the original trial history.

9.  All subscription state changes must be idempotent and reconciled against verified payment-provider events.

# 3.4 Subscription plan model

  -------------------------------------------------------------------------------------------------------------------------------------
  **Plan field**                      **Requirement**
  ----------------------------------- -------------------------------------------------------------------------------------------------
  Name and description                Admin-editable; localized display copy

  Billing interval                    Monthly or yearly

  Price and currency                  Configurable by market/plan; no hardcoded PKR-only assumptions

  Feature entitlements                Feature flags and limits stored as plan entitlements

  Usage limits                        Staff, branches, bookings, storage or other approved limits

  Trial eligibility                   Configurable; default seven-day no-card trial for eligible new businesses

  Tax and invoice settings            Country-aware tax fields; obtain professional review before tax calculation goes live

  Status/version                      Draft, active, archived; existing subscriptions retain the agreed price/version unless migrated
  -------------------------------------------------------------------------------------------------------------------------------------

# 3.5 Non-functional requirements

  ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Area**                            **Requirement / target**
  ----------------------------------- ------------------------------------------------------------------------------------------------------------------------------------------------------------
  Performance                         95th percentile for normal authenticated API reads under 500 ms at agreed load; booking/search UX should feel responsive; targets validated by load tests.

  Availability                        Initial target 99.5%; move toward 99.9% as operations and budget mature.

  Security                            TLS, secure password hashing, secrets management, least privilege, rate limiting, input validation and OWASP-aligned controls.

  Tenant isolation                    Automated tests for cross-tenant read/write attempts; tenant context enforced in service and repository layers.

  Accessibility                       Target WCAG 2.2 AA for web and accessible native controls on mobile.

  Localization                        English and Urdu; RTL QA; timezone and currency correctness.

  Reliability                         Idempotent payment webhooks, transactional booking/commission operations, retries and dead-letter handling.

  Backup/recovery                     Automated encrypted backups; define RPO/RTO before production and test restore procedures.

  Observability                       Structured logs, metrics, traces, error monitoring, uptime alerts and audit events.

  Maintainability                     Modular architecture, typed contracts, automated tests, API docs and migration discipline.

  Privacy                             Data minimization, retention/deletion workflows, consent and export capabilities aligned with target markets\' legal obligations.
  ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

# 4. Functional Design Specification (FSD)

# 4.1 Global navigation and role-aware workspaces

  ----------------------------------------------------------------------------------------------------------------------------------------------------------
  **Workspace**                       **Primary navigation**
  ----------------------------------- ----------------------------------------------------------------------------------------------------------------------
  Owner                               Overview, Calendar, Queue, Customers, Services, Staff, Payments, Reports, Branches, Settings, Subscription

  Receptionist                        Today, Calendar, Walk-ins, Live Queue, Customers, Payments (permission-controlled)

  Staff                               My Schedule, My Appointments, Queue/Service status, Commission summary, Profile

  Customer                            Salon profile, Book appointment, My bookings, Queue status, Profile

  Super Admin                         Platform overview, Businesses, Users, Plans, Subscriptions, Trials, Payments, Coupons, Support, Audit logs, Settings
  ----------------------------------------------------------------------------------------------------------------------------------------------------------

# 4.2 Core screen specifications

  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Screen / flow**                   **Functional behavior**
  ----------------------------------- --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  Public marketing website            Home, product features, pricing, supported business types, FAQs, contact, legal pages and signup CTA. Responsive, SEO-ready and localized.

  Business onboarding                 Create owner account; verify contact; create salon/barber profile; select business type; set country, timezone, currency and language; add branch; define opening hours; add first services; invite staff; activate workspace/trial.

  Owner dashboard                     KPI cards for today\'s bookings, completed, pending, cancelled, revenue and customers; charts; next appointments; queue snapshot; staff availability; date/branch filters.

  Calendar and appointments           Day/week views; filter by branch, staff and status; create/edit/reschedule/cancel; conflict warnings; appointment detail drawer; audit timeline.

  Walk-in and queue                   Register/search customer; choose service; assign staff or auto-assign; issue queue number; show waiting/in-service/completed; estimated wait; live refresh; staff reassignment.

  Customer CRM                        Search/filter; profile; notes; consent flags; history; spend and visit summary; preferred staff; duplicate warning; export governed by permission.

  Services catalogue                  Categories; service CRUD; duration; price; buffer time; eligible staff; visibility; branch availability; active/inactive.

  Staff workspace                     Staff profile; assigned services; shift templates; breaks; time off; attendance; appointment list; commission summary.

  Payments and receipt                Record payment method, amount, discount, tax if configured, split payments and reference; generate receipt; refund/void flow with permissions and audit.

  Reports                             Revenue by date/branch/service/staff; appointment status; cancellation/no-show; returning customers; commissions; payment method; export.

  Customer booking flow               Open salon slug/deep link; choose service; choose staff or any available; choose date/time; enter contact; review cancellation terms; confirm; receive booking reference.

  Customer appointment area           Upcoming/past bookings; cancel/reschedule within policy; reminders; appointment details; queue status where enabled.

  Subscription and billing            Current plan/status; trial countdown; compare plans; monthly/yearly toggle; invoice history; payment method; cancel/renew; retry failed payment; support.

  Super Admin overview                Global KPIs: businesses, active trials, paid subscriptions, MRR/ARR, failed payments, churn and trial conversion; filters and drill-down.

  Super Admin business detail         Business profile, owner, users, branches, plan, trial history, subscription events, support notes and audited suspend/reactivate/extend actions.
  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

# 4.3 Appointment state machine

Recommended states: pending_confirmation → confirmed → checked_in → in_progress → completed. Alternate terminal states: cancelled and no_show. State transitions must be validated server-side. A completed appointment can be corrected only through an audited adjustment, not by silently overwriting its history.

# 4.4 Queue rules

-   Queue sequence is scoped to branch and business-local business date; persist a stable queue entry ID independent of the visible number.

-   Estimate waiting time from active service duration and queue order; display as an estimate, not a guarantee.

-   Staff or receptionist status changes publish real-time events to authorized subscribers.

-   Queue updates must handle reconnects by fetching canonical state; do not trust client-only event history.

-   Queue priority overrides require a reason and permission.

# 4.5 Commission rules

-   Commission basis must be explicitly configured: service subtotal before tax/discount, or another owner-selected basis.

-   Rule precedence: service+staff override → staff default → business default. Display the applied rule on the appointment/payment record.

-   Create a unique commission ledger entry keyed to eligible appointment/service/staff; enforce idempotency.

-   Refunds, cancellations after completion, discounts and manual adjustments must have explicit configurable treatment and audit history.

-   Commission reports are estimates until the salon closes/reconciles the relevant period.

# 4.6 Notifications

  -------------------------------------------------------------------------------------------------------------------------------------
  **Trigger**                           **Recipient**                                     **Channels**
  ------------------------------------- ------------------------------------------------- ---------------------------------------------
  Booking created/changed               Customer and salon roles                          In-app; email/SMS/WhatsApp where configured

  Appointment reminder                  Customer                                          Push/in-app; email/SMS/WhatsApp opt-in

  Queue turn approaching                Customer                                          Push/in-app; optional WhatsApp/SMS

  Staff assigned/reassigned             Staff                                             Push/in-app

  Trial ending/expired                  Owner                                             In-app and email

  Subscription payment failed/renewed   Owner and finance contact                         In-app and email

  Admin account action                  Affected owner / platform admins as appropriate   In-app/email and audit log
  -------------------------------------------------------------------------------------------------------------------------------------

# 5. Internationalization, localization and branding

# 5.1 English and Urdu

-   Use translation keys, not inline hardcoded user-facing strings.

-   Use a layout direction provider; Urdu must set document direction to RTL and native layout direction appropriately.

-   Test mirrored navigation, chevrons, date pickers, tables, charts, input adornments and mixed Urdu/English phone/email values.

-   Choose a licensed Urdu-capable font with suitable web and mobile embedding rights; define fallback fonts.

-   Support language preference at user level, with business default for customer-facing booking pages.

-   Store canonical numeric/date values; format them at presentation time.

# 5.2 Globalization

-   Store money as integer minor units plus ISO 4217 currency code; never use floating-point arithmetic for money.

-   Store timestamps in UTC; store IANA timezone identifiers for business and branch.

-   Support country-specific address fields, phone formats and tax configuration.

-   Plan localized content and currency display separately from settlement currency.

-   Do not imply tax compliance in a market until local requirements have been reviewed.

# 5.3 Brand direction

Create a new brand name, logo, color system, typography and domain after trademark/domain checks. Design direction: minimal, premium, calm and professional; warm off-white surfaces, restrained indigo/purple primary, subtle gold accent, clear typography, accessible contrast, compact data-dense layouts and restrained motion. Avoid copying the reference video\'s branding.

Brand name is intentionally undecided. Treat it as a discovery deliverable, not a hardcoded implementation assumption.

# 6. Technical architecture

# 6.1 Recommended stack

  ---------------------------------------------------------------------------------------------------------
  **Layer**                           **Technology / approach**
  ----------------------------------- ---------------------------------------------------------------------
  Web                                 Next.js + React + TypeScript

  Mobile                              React Native + Expo + TypeScript

  UI web                              Tailwind CSS + shadcn/ui + Radix UI; shared tokens

  Forms/validation                    React Hook Form + Zod

  Data fetching                       TanStack Query

  Backend                             NestJS modular monolith; REST API with OpenAPI

  Database                            PostgreSQL

  ORM/migrations                      Prisma

  Realtime                            Socket.IO or managed WebSocket layer

  Jobs/cache                          Redis + BullMQ

  Storage                             S3-compatible object storage; signed upload/download URLs

  Push                                FCM for Android; APNs for iOS via a managed push service

  Testing                             Vitest/Jest, Supertest, Playwright, mobile E2E tooling

  Observability                       Structured logs, error tracking, metrics and tracing

  Deployment                          Docker, CI/CD, managed PostgreSQL and Redis; environment separation
  ---------------------------------------------------------------------------------------------------------

# 6.2 Monorepo structure

Use a TypeScript monorepo (e.g. pnpm workspaces with Turborepo) so contracts, validation schemas, design tokens and domain types can be shared without coupling platform-specific UI.

salon-saas/\
apps/\
web/ \# marketing + salon workspace + customer booking\
mobile/ \# Expo Android/iOS app\
admin/ \# Super Admin portal\
api/ \# NestJS API\
packages/\
ui-web/\
design-tokens/\
api-client/\
contracts/\
validation/\
database/\
i18n/\
config/\
docs/\
PRD.md\
SRS.md\
FSD.md\
ARCHITECTURE.md\
DATABASE.md\
API.md\
SECURITY.md\
TESTING.md\
DEPLOYMENT.md\
skills/\
product-architecture/\
nextjs-frontend/\
react-native-expo/\
nestjs-backend/\
postgres-prisma/\
multi-tenancy/\
auth-rbac/\
booking-engine/\
realtime-queue/\
subscription-billing/\
payment-integrations/\
i18n-rtl/\
ui-ux/\
testing-qa/\
security/\
devops/

# 6.3 Backend modules

-   Identity & Access: users, sessions, MFA/OTP, invitations, roles and permissions.

-   Tenancy & Business: businesses, memberships, branches, settings and plan entitlements.

-   Catalog: service categories, services, staff-service mapping and pricing.

-   Scheduling: opening hours, staff shifts, breaks, leave, availability and booking conflicts.

-   Appointments: lifecycle, rescheduling, cancellations, walk-ins and audit trail.

-   Queue: queue entries, status, wait estimation and realtime events.

-   CRM: customer profiles, notes, consent, history and deduplication.

-   Workforce: staff profiles, attendance, commission rules and ledger.

-   Payments: salon transaction records, refunds, receipts and reconciliation.

-   Subscriptions: plans, trial, entitlements, invoices, renewals and provider adapters.

-   Notifications: templates, preferences, delivery jobs and provider adapters.

-   Reporting: aggregated metrics and exports.

-   Platform Admin: global administration, support actions and audit logs.

# 6.4 Multi-tenancy and data isolation

-   Use a shared PostgreSQL database with business_id on every tenant-owned table for MVP; evaluate schema/database isolation only if enterprise requirements justify it.

-   Derive tenant context from authenticated membership and selected workspace; never trust a client-supplied business_id alone.

-   Apply tenant scoping in service/repository layer and consider PostgreSQL row-level security as defense in depth.

-   Add composite unique constraints and foreign keys that include business_id where needed to prevent cross-tenant references.

-   Test IDOR, cross-tenant search, export, file access, realtime channels and background jobs.

-   Super Admin cross-tenant access must use explicit privileged service paths and be audited.

# 6.5 Initial data model

  ------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Domain**                          **Core entities**
  ----------------------------------- ------------------------------------------------------------------------------------------------------------------------
  Identity                            User, Session, UserVerification, BusinessMembership, Role, Permission, Invitation

  Business                            Business, Branch, BusinessSetting, BusinessHour, Holiday

  Scheduling                          StaffProfile, StaffShift, StaffBreak, StaffLeave, Service, ServiceCategory, StaffService

  Customers                           Customer, CustomerNote, CustomerConsent

  Operations                          Appointment, AppointmentEvent, QueueEntry, QueueEvent

  Finance                             SalonPayment, PaymentAllocation, Refund, CommissionRule, CommissionLedger, Expense (later)

  SaaS billing                        Plan, PlanVersion, PlanEntitlement, Trial, Subscription, SubscriptionEvent, Invoice, ProviderCustomer, ProviderPayment

  Platform                            Notification, NotificationPreference, AuditLog, SupportTicket, Coupon
  ------------------------------------------------------------------------------------------------------------------------------------------------------------

# 6.6 API conventions

-   Version APIs (e.g. /api/v1); publish OpenAPI specification.

-   Use consistent error envelope, pagination, filtering, sorting and request correlation IDs.

-   Use idempotency keys for booking creation where duplicate submissions are possible, payment operations and webhook processing.

-   Use UTC ISO-8601 timestamps and ISO currency codes in API contracts.

-   Never return secrets, raw card data or unnecessary personal information.

-   Use signed webhooks and verify provider signatures before processing.

# 7. Payment and subscription integration strategy

# 7.1 Provider abstraction

Implement a BillingProvider interface so each provider is an adapter. The internal subscription ledger is the source of application entitlements; provider events are verified inputs reconciled into that ledger. Do not couple business rules to a gateway\'s proprietary status names.

-   Required adapter operations: create checkout/session, create or update customer, charge/renew where supported, cancel, refund, retrieve transaction, verify webhook, and map provider events.

-   Keep provider customer IDs, subscription IDs, payment IDs and webhook event IDs in dedicated mapping tables.

-   Store raw webhook payloads securely with limited retention for debugging and reconciliation; redact sensitive fields.

-   Use a scheduled reconciliation job to compare local subscriptions with provider state.

-   Support manual/offline invoice payment as an admin-controlled fallback if business operations require it.

# 7.2 Pakistan and international provider evaluation

Do not hardcode Stripe as the sole provider. Merchant availability, recurring billing, international card acceptance, settlement currencies, payout eligibility, refunds, tokenization, fees and legal entity requirements must be verified directly before contract selection.

  ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Candidate**                               **Why evaluate**                                                                          **Validation required**
  ------------------------------------------- ----------------------------------------------------------------------------------------- -------------------------------------------------------------------------------------------------------------------------------------------
  UBL eCommerce gateway                       Published material states international cards and recurring transactions are supported.   Merchant eligibility, tokenization, recurring API, settlement, refund APIs, sandbox and SaaS subscription use case approval.

  Neem                                        Advertises domestic/international cards and AutoPay recurring collections.                Contractual eligibility, supported recurring schedules, international card acceptance, fees, settlement and webhook support.

  International merchant-of-record/provider   Potential path for global tax/checkout/subscription handling.                             Pakistan founder/business eligibility, product approval, payout destination, currency, chargebacks, tax scope and platform/app-store fit.

  Additional local gateway                    Potential alternative for local cards/wallets/bank rails.                                 Recurring capability, merchant onboarding, API quality, settlement and support.
  ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

Provider shortlist is not a final selection or endorsement. Obtain written confirmation and test a complete monthly/yearly renewal, failure, cancellation and refund lifecycle before choosing.

# 7.3 App Store and Play billing

Mobile distribution introduces store-policy requirements for digital SaaS functionality. The implementation MUST include a policy review before submission and a billing design that can support StoreKit and Google Play Billing where required. The applicable treatment may depend on whether the app is sold directly to organizations, whether it is a companion app for existing web customers, the storefront/territory and current program rules. Do not assume web checkout links are permitted in every app/storefront.

-   Create an internal entitlement service independent of payment provider.

-   Map Apple/Google purchase tokens and transaction IDs to the same business subscription/entitlement model.

-   Verify purchase receipts/server notifications on the backend.

-   Prevent duplicate charging when a user already has an active subscription through another permitted channel.

-   Provide restore purchases and subscription management links where required.

-   Document app-review notes and the business-to-business use case accurately.

# 8. Security, privacy and compliance

-   Use Argon2id or a current OWASP-recommended password hashing configuration; never store plaintext passwords.

-   Use secure, HTTP-only, SameSite cookies on web where applicable; protect refresh tokens on mobile using secure device storage.

-   Implement MFA for Super Admin and strongly recommend it for salon owners.

-   Apply rate limits and abuse detection to login, OTP, booking and public endpoints.

-   Validate and sanitize all input; protect against injection, XSS, CSRF, SSRF and insecure direct object references.

-   Encrypt transport and sensitive data at rest; manage keys and secrets outside source control.

-   Apply least-privilege access and time-limited audited support access.

-   Define privacy notices, data processing terms, retention, export and deletion workflows for each launch market.

-   Use payment-hosted/tokenized checkout; do not store raw PAN or CVV.

-   Run dependency scanning, secret scanning, static analysis and penetration testing before launch.

# 8.1 Audit events

Record actor, business context, action, target resource, timestamp, request ID, reason, before/after values where safe, and source channel for sensitive actions including role changes, commission adjustments, refunds, subscription changes, trial extensions, suspensions and data exports.

# 9. Implementation plan

  ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Phase**                            **Scope**                                                                                                     **Exit criteria**
  ------------------------------------ ------------------------------------------------------------------------------------------------------------- ------------------------------------------------------------------------------------
  0\. Discovery & product definition   Confirm brand, MVP scope, pricing hypotheses, country launch order, legal review and provider discovery.      Approved PRD, prioritized backlog, brand brief, payment feasibility notes.

  1\. Foundation                       Monorepo, CI/CD, environments, design tokens, i18n foundation, database, API conventions, observability.      Deployable skeleton; migrations; lint/typecheck/test pipeline; English/Urdu shell.

  2\. Identity & tenancy               Registration, login, owner onboarding, memberships, roles, business/branch model, tenant isolation.           Automated cross-tenant tests pass; onboarding creates workspace and trial.

  3\. Catalog & scheduling             Services, staff, shifts, breaks, holidays, availability engine.                                               Availability and conflict test suite passes.

  4\. Booking & CRM                    Public booking, receptionist booking, walk-ins, appointment lifecycle, customer profiles.                     End-to-end booking and cancellation flows work on web/mobile.

  5\. Queue & workforce                Live queue, realtime events, staff workspace, attendance basics, commission ledger.                           Queue reconnect and commission idempotency tests pass.

  6\. Payments & operations            Salon payments, receipts, refunds, reports and notification providers.                                        Payment records reconcile; reporting matches ledger test fixtures.

  7\. SaaS billing                     Plans, monthly/yearly checkout, trial expiry, renewals, retries, grace periods, entitlements and webhooks.    Sandbox monthly/yearly lifecycle, failure, cancellation and refund tests pass.

  8\. Super Admin                      Global dashboard, business/user management, plans, trials, payments, support and audit.                       Admin RBAC and audit tests pass.

  9\. Mobile completion                iOS/Android role-aware flows, push, deep links, secure storage, store billing integration where required.     Device QA, accessibility checks and store policy review completed.

  10\. Hardening & launch              Load/security tests, backups, restore drill, localization QA, analytics, legal pages, app-store submission.   Go-live checklist signed; rollback and incident runbooks ready.
  ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

# 9.1 Suggested MVP release

For a credible first commercial release, prioritize owner onboarding, services, staff, appointment calendar, customer booking, receptionist walk-ins, queue, basic CRM, customer payments, basic commission, seven-day trial, monthly/yearly subscription, Super Admin controls, English/Urdu and cross-platform mobile access. Advanced payroll, inventory, marketing automation and complex multi-branch analytics should remain later releases.

# 9.2 Delivery approach

-   Build vertical slices: database → API → UI → tests → telemetry for each feature.

-   Use feature flags for staged rollout and plan entitlements.

-   Maintain separate development, staging and production environments.

-   Use migration review and backward-compatible deploys.

-   Run weekly product demos against acceptance criteria rather than judging completion by generated code volume.

-   Require human review for security, payments, data migrations, financial calculations and app-store compliance.

# 10. Quality assurance and acceptance criteria

☐ New eligible salon can register and activate a seven-day trial without a card.

☐ Trial expiry is enforced by the API at the correct timestamp and owner retains billing/data export access.

☐ Owner can configure salon/barber business profile, branch, hours, services, staff and shifts.

☐ Customer can book only genuinely available slots; concurrent booking attempts cannot double-book staff.

☐ Receptionist can create a walk-in and manage the live queue.

☐ Staff can see only assigned/authorized appointments and own commission details.

☐ Customer history is visible only to authorized members of the relevant salon.

☐ Commission is calculated once, uses the configured basis/rule precedence and can be audited.

☐ Salon payments and SaaS subscription payments are stored and reported separately.

☐ Monthly and yearly subscription checkout, renewal, failure, cancellation, refund and webhook replay are tested.

☐ Admin can extend a trial, suspend/reactivate a business and change plan with audit evidence.

☐ Cross-tenant access tests fail closed across APIs, exports, uploads and realtime events.

☐ English and Urdu work across web and mobile; RTL layout is tested on representative screens.

☐ Currency, date, time and timezone behavior is correct for Pakistan and at least one international test locale.

☐ iOS and Android purchase/access behavior passes the current store-policy review for the chosen distribution model.

☐ Backup restoration, monitoring alerts and rollback procedures are rehearsed.

# 11. Risks and decisions requiring validation

  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  **Risk / open item**                                 **Mitigation / decision gate**
  ---------------------------------------------------- ---------------------------------------------------------------------------------------------------------------------
  Payment provider eligibility and recurring billing   Obtain written merchant approval and run sandbox lifecycle before committing to provider.

  App Store / Play billing rules                       Review current policy for exact B2B model, app functionality and territories before mobile checkout implementation.

  International tax and privacy obligations            Obtain market-specific legal/accounting review before selling in each country.

  Urdu RTL complexity                                  Establish RTL design tokens and automated/manual visual QA in Phase 1, not at the end.

  Booking race conditions                              Use transactions, conflict checks, idempotency and concurrency tests.

  Trial abuse                                          Business-level eligibility checks, verified contact details, risk signals and audited admin overrides.

  Scope expansion                                      Keep payroll, inventory, advanced marketing and marketplace features outside MVP unless formally prioritized.

  Brand availability                                   Complete name, domain and trademark screening before public launch.
  --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

# 12. Required project-specific AI skills

  ----------------------------------------------------------------------------------------------------------------------------------
  **Skill file**                      **Required contents**
  ----------------------------------- ----------------------------------------------------------------------------------------------
  product-architecture/SKILL.md       Domain map, module boundaries, ADR conventions, dependency rules.

  nextjs-frontend/SKILL.md            App Router conventions, server/client boundaries, forms, accessibility and performance.

  react-native-expo/SKILL.md          Navigation, native storage, push, deep links, platform-specific UX and release builds.

  nestjs-backend/SKILL.md             Module structure, DTO validation, guards, services, OpenAPI and error handling.

  postgres-prisma/SKILL.md            Schema design, migrations, transactions, indexes, tenant-safe query patterns.

  multi-tenancy/SKILL.md              Tenant resolution, isolation checklist, RLS strategy and cross-tenant test patterns.

  auth-rbac/SKILL.md                  Session lifecycle, MFA, invitation flow, roles and permissions.

  booking-engine/SKILL.md             Availability calculation, timezone rules, conflict prevention and appointment state machine.

  realtime-queue/SKILL.md             Event contracts, reconnect strategy, queue estimation and authorization.

  subscription-billing/SKILL.md       Trial lifecycle, entitlements, plan versions, idempotency and reconciliation.

  payment-integrations/SKILL.md       Provider adapter interface, webhook verification, refunds and PCI-safe patterns.

  i18n-rtl/SKILL.md                   Translation keys, locale formatting, Urdu RTL and visual QA.

  testing-qa/SKILL.md                 Unit/integration/E2E strategy, fixtures, contract tests and release gates.

  security/SKILL.md                   Threat model, OWASP checks, secrets, audit and privacy controls.

  devops/SKILL.md                     Docker, CI/CD, environments, backups, monitoring, rollout and rollback.
  ----------------------------------------------------------------------------------------------------------------------------------

AI coding rule: the agent must read the relevant skill and docs before modifying a module, create/update tests with every feature, avoid inventing product requirements, and stop for human approval on payment-provider contracts, security-sensitive changes, production data migrations and legal/store-policy interpretations.

# 13. Definition of done

-   Acceptance criteria pass on web, Android and iOS where applicable.

-   English and Urdu strings are complete for the delivered scope.

-   API authorization and tenant isolation tests pass.

-   Unit, integration and E2E tests pass in CI.

-   OpenAPI and user-facing help text are updated.

-   Audit events and operational logs exist for sensitive workflows.

-   Accessibility, performance and security checks meet release gates.

-   Feature flags, monitoring, backup and rollback plans are in place.

-   Product owner signs off against the agreed release scope.

# 14. Reference policy and payment research

Apple App Review Guidelines, section 3.1 (payments and subscriptions): https://developer.apple.com/app-store/review/guidelines/

Google Play Payments policy: https://support.google.com/googleplay/android-developer/answer/10281818

UBL Internet Payment Gateway: https://www.ubldigital.com/ublpay/InternetPaymentGateway

Neem payment gateway: https://www.neem.io/payment-gateway

These references are starting points for validation, not legal advice or a guarantee of merchant eligibility. Re-check policy and provider terms immediately before implementation and submission.
