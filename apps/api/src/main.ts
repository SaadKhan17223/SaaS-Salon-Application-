import { createApp } from './app.module';

// On Vercel the site's own address is known, so links in emails work without extra setup.
if (process.env.VERCEL_PROJECT_PRODUCTION_URL) process.env.WEB_ORIGIN ||= `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;

async function main() {
  const app = await createApp();
  await app.listen(Number(process.env.PORT ?? 4000));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
