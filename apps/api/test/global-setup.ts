import { execSync } from 'node:child_process';

/** Recreates the test database from the real migrations. Refuses to touch anything not named *_test. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://salon:salon@localhost:5432/salon_test';
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must point to a database whose name ends in _test');
  const env = { ...process.env, DATABASE_URL: url };
  const cwd = '../../packages/database';
  execSync('pnpm exec prisma db execute --schema prisma/schema.prisma --stdin', { cwd, env, input: 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' });
  execSync('pnpm exec prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  process.env.DATABASE_URL = url;
  process.env.APP_SECRET = 'test-secret-test-secret-test-secret-0000';
  process.env.WEB_ORIGIN = 'http://localhost:3000';
  process.env.TRUST_PROXY_HOPS = '1';
  process.env.BILLING_SANDBOX = '1';
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.ADMIN_SETUP_TOKEN = 'test-setup-token-test-setup-token';
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL_UNPOOLED;
}
