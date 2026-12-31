// Applies pending database migrations while the API is being deployed.
// Opt in with MIGRATE_ON_DEPLOY=1. Meant for the preview: a real production database needs a
// person to review each migration first (see AGENTS.md).
import { execSync } from 'node:child_process';

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (process.env.MIGRATE_ON_DEPLOY !== '1') console.log('Migrations skipped: MIGRATE_ON_DEPLOY is not 1.');
else if (!url) console.log('Migrations skipped: no database is connected yet.');
else execSync('pnpm --filter @salon/database migrate', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
