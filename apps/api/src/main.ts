import { createApp } from './app';

async function main() {
  const app = await createApp();
  await app.listen(Number(process.env.PORT ?? 4000));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
