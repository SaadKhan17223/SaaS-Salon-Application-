import { hash } from '@node-rs/argon2';
import { PrismaClient } from '@salon/database';
import { prepareDemo } from './demo/demo';

/** Demo salons for local development. A public preview uses DEMO_MODE instead, which has no password. */
const PASSWORD = 'demo-password-123';
const db = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('This demo data has a public password and must never reach production');
  const passwordHash = await hash(PASSWORD);
  const salons = await db.$transaction((tx) => prepareDemo(tx, passwordHash), { timeout: 60_000 });
  for (const s of salons) console.log(`Sign in as ${s.email} / ${PASSWORD}, book at /b/${s.slug}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
