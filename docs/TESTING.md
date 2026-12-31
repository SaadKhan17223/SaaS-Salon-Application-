# Testing

## API

`pnpm --filter @salon/api test` rebuilds a `*_test` database from the real migrations and runs against it. Set `TEST_DATABASE_URL` if yours is not `postgresql://salon:salon@localhost:5432/salon_test`. The tests refuse any database whose name does not end in `_test`, because they erase it.

Time is controlled through the `Clock` provider, so trial expiry is checked to the millisecond. Each request uses a new client address, so rate limits stay switched on.

## Browser

Start the API and web app with demo data loaded, keep the API log in a file, then:

```bash
pnpm --filter @salon/web exec playwright install chromium
E2E_API_LOG=/path/to/api.log pnpm --filter @salon/web e2e
```

The log supplies the emailed verification code. Set `SHOTS=/some/folder` to save every screen in both languages at 360 and 1280 pixels. The browser runs in New York time on purpose, to catch times shown in the visitor's zone instead of the salon's.

## Rules

- A new tenant-owned table needs `business_id` and a policy. A test fails if row-level security is missing.
- A new endpoint needs a test that another salon gets 404.
- Missing Urdu text fails the type check.
