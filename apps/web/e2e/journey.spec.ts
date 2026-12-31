import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const run = Date.now().toString().slice(-7);
const email = `owner${run}@example.com`;
const slug = `e2e-${run}`;

async function emailedCode(to: string) {
  const log = process.env.E2E_API_LOG;
  if (!log) throw new Error('Set E2E_API_LOG to the API log file');
  const find = () => [...readFileSync(log, 'utf8').matchAll(new RegExp(`To ${to}: (\\d{6})`, 'g'))].at(-1)?.[1];
  await expect.poll(find).toBeTruthy();
  return find()!;
}
const noSidewaysScroll = (page: Page) =>
  expect(page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).resolves.toBeLessThanOrEqual(1);

test('owner opens a salon, a customer books, reception completes it', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: 'Start 7 free days' }).first().click();
  await page.getByLabel('Your name').fill('Nadia Hussain');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();

  await page.getByLabel('Code').fill(await emailedCode(email));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.getByLabel('Salon name').fill('Test Salon');
  await page.getByLabel('Salon phone').fill(`0300 ${run}`);
  await page.getByLabel('City').fill('Karachi');
  await page.getByLabel('Booking link').fill(slug);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'When are you open?' })).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: 'Sunday' }).getByRole('button', { name: 'Add period' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel('Name', { exact: true }).first().fill('Hina');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Hina' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).nth(1).fill('Haircut');
  await page.getByLabel('Name in Urdu').fill('ہیئر کٹ');
  await page.getByLabel('Price (PKR)').fill('1,500');
  await page.getByRole('button', { name: 'Add service' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Haircut' })).toContainText('1,500');
  await page.getByLabel('Name', { exact: true }).nth(1).fill('Beard trim');
  await page.getByLabel('Price (PKR)').fill('500');
  await page.getByRole('button', { name: 'Add service' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Beard trim' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Open my salon' }).click();
  await expect(page.getByText(/Free trial ends/)).toBeVisible();

  // A customer, on a phone, with no account.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-GB' })).newPage();
  await phone.goto(`/b/${slug}`);
  await phone.getByRole('checkbox', { name: /Haircut/ }).check();
  await phone.getByRole('checkbox', { name: /Beard trim/ }).check();
  await expect(phone.getByRole('status')).toContainText('2,000');
  await expect(phone.getByRole('status')).toContainText('1 hour');
  await noSidewaysScroll(phone);
  await phone.getByRole('button', { name: 'Choose a time' }).click();
  await phone.getByRole('button', { name: /^[A-Z][a-z]{2,3}\s?\d+$/ }).nth(1).click();
  const slot = phone.getByRole('button', { name: /^2:00\s?pm$/i });
  await slot.click();
  await phone.getByLabel('Name').fill('Sara Malik');
  await phone.getByLabel('Mobile number').fill('0333 7654321');
  await noSidewaysScroll(phone);
  await phone.getByRole('button', { name: /^Book 2:00/ }).click();
  await expect(phone.getByRole('heading', { name: 'You are booked' })).toBeVisible();
  await phone.getByRole('link', { name: 'View my booking' }).click();
  await phone.getByRole('button', { name: 'Choose another time' }).click();
  await phone.getByRole('button', { name: /^4:00\s?pm$/i }).click();
  await phone.getByRole('button', { name: 'Move appointment' }).click();
  await expect(phone.getByText('Your booking has moved')).toBeVisible();

  // Back at the desk.
  await page.reload();
  await page.getByRole('button', { name: /Sara Malik/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('4:00');
  await expect(dialog).toContainText('by the customer');
  await expect(dialog.getByRole('list', { name: 'Services' }).getByRole('listitem')).toHaveCount(3); // two services and the total
  for (const action of ['Check in', 'Start service', 'Complete']) await dialog.getByRole('button', { name: action }).click();
  await expect(dialog.getByRole('button', { name: 'Complete' })).toHaveCount(0);

  // Discount, part payment, the rest, then a refund. Two services at 1,500 and 500.
  const bill = dialog.getByRole('region', { name: 'Payment' });
  await bill.getByRole('button', { name: 'Discount' }).click();
  await bill.getByLabel('Amount (PKR)').fill('200');
  await bill.getByLabel('Reason').fill('First visit');
  await bill.getByRole('button', { name: 'Set discount' }).click();
  await expect(bill).toContainText('1,800');
  await bill.getByRole('button', { name: 'Take payment' }).click();
  await bill.getByLabel('Amount (PKR)').fill('1,000');
  await bill.getByRole('button', { name: 'Record payment' }).click();
  await expect(bill).toContainText('Partly paid');
  await bill.getByRole('button', { name: 'Take payment' }).click();
  await bill.getByLabel('Method').selectOption({ label: 'JazzCash' });
  await bill.getByRole('button', { name: 'Record payment' }).click();
  await expect(bill.getByText('Paid', { exact: true })).toBeVisible();
  await bill.getByRole('button', { name: 'Refund' }).first().click();
  await bill.getByLabel('Amount (PKR)').fill('100');
  await bill.getByLabel('Reason').fill('Waited too long');
  await bill.getByRole('button', { name: 'Give refund' }).click();
  await expect(bill).toContainText('Waited too long');
  if (process.env.SHOTS) await bill.screenshot({ path: `${process.env.SHOTS}/bill.png` });
  const receipt = page.context().waitForEvent('page');
  await bill.getByRole('link', { name: 'Receipt' }).click();
  await expect((await receipt).getByText('1,800').first()).toBeVisible();
  if (process.env.SHOTS) await (await receipt).screenshot({ path: `${process.env.SHOTS}/receipt.png` });
  await (await receipt).close();
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Desk booking with a duplicate warning.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'New appointment' }).click();
  await dialog.getByRole('button', { name: 'New customer' }).click();
  await dialog.getByLabel('Name').fill('Sara M');
  await dialog.getByLabel('Phone').fill('+92 333 7654321');
  await dialog.getByRole('button', { name: 'Add customer' }).click();
  await dialog.getByRole('button', { name: 'Use Sara Malik' }).click();
  await dialog.getByLabel('Service').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Add another service' }).click();
  await dialog.getByLabel('Service').nth(1).selectOption({ index: 1 });
  await dialog.getByRole('button', { name: /^12:00\s?pm$/i }).click();
  await dialog.getByRole('button', { name: 'Book appointment' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Hina' }).getByRole('button')).toHaveCount(4);

  // Live queue: a second screen sees the change without reloading, and the customer follows on a phone.
  await page.getByRole('link', { name: 'Queue' }).click();
  await page.waitForURL(/\/queue$/);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await expect(second.getByText('Live', { exact: true })).toBeVisible();
  const reply = page.waitForResponse((r) => r.url().endsWith('/queue') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Add to queue' }).click();
  await dialog.getByRole('searchbox').fill('0333 765');
  await dialog.getByRole('button', { name: /Sara Malik/ }).click();
  await dialog.getByLabel('Service').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Add to queue' }).click();
  const { token } = (await (await reply).json()) as { token: string };
  await expect(second.getByText('Sara Malik')).toBeVisible({ timeout: 5000 });
  await phone.goto(`/queue#${token}`);
  await expect(phone.getByText('You are next')).toBeVisible();
  await page.getByRole('combobox', { name: 'More, 1' }).selectOption('remove');
  await dialog.getByLabel('Reason').fill('Could not wait');
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(phone.getByText('You are no longer in the queue.')).toBeVisible({ timeout: 5000 });
  await second.close();

  // Commission rule.
  await page.getByRole('link', { name: 'Commission' }).click();
  await page.getByLabel('Percent', { exact: true }).fill('40');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Everyone' })).toContainText('40%');

  // Reports agree with the till, and the customer's booking was announced.
  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByText('Money received', { exact: true }).locator('..')).toContainText('1,700');
  await page.getByRole('button', { name: /^Notifications/ }).filter({ visible: true }).click();
  await expect(dialog).toContainText('Sara Malik booked for');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Buying a plan with the test provider.
  await page.getByRole('link', { name: 'Plan and billing' }).click();
  await page.getByRole('button', { name: /Try a test payment|Choose plan/ }).first().click();
  await page.getByRole('button', { name: 'Simulate a declined card' }).click();
  await expect(page.getByText('The payment did not go through')).toBeVisible();
  await page.getByRole('button', { name: 'Pay (test)' }).click();
  await expect(page.getByText(/^Renews on/)).toBeVisible();

  // Same screens in Urdu.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'اردو' }).filter({ visible: true }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('کیلنڈر');
});

/** What an authenticator app would show. */
function authenticator(secret: string, at = Date.now()) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('platform admin sets up, prices a plan and extends a trial', async ({ page }) => {
  test.skip(!process.env.ADMIN_SETUP_TOKEN, 'Needs a database without administrators and ADMIN_SETUP_TOKEN');
  await page.goto(`/admin/setup#${process.env.ADMIN_SETUP_TOKEN}`);
  await page.getByLabel('Your name').fill('Root');
  await page.getByLabel('Email').fill('root@example.com');
  await page.getByLabel('Password').fill('a long admin password');
  await page.getByRole('button', { name: 'Create administrator' }).click();
  const secret = await page.locator('code').innerText();
  await page.getByRole('link', { name: /Sign in/ }).click();
  await page.getByLabel('Email').fill('root@example.com');
  await page.getByLabel('Password').fill('a long admin password');
  await page.getByLabel(/^Code/).fill(authenticator(secret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Open salons')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/admin-overview.png` });

  await page.getByRole('button', { name: 'Plans', exact: true }).click();
  await page.getByRole('button', { name: 'Add plan' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(`Plan ${run}`);
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  const plan = page.locator('section').filter({ hasText: `Plan ${run}` });
  await plan.getByRole('button', { name: 'Set a price' }).click();
  await dialog.getByLabel('Price').fill('2,500');
  await dialog.getByRole('button', { name: 'Save price' }).click();
  await expect(plan).toContainText('2,500 per month');

  await page.getByRole('button', { name: 'Salons', exact: true }).click();
  await page.getByRole('searchbox').fill('demo-london');
  await page.getByRole('button', { name: /Reid & Sons/ }).click();
  await page.getByRole('button', { name: 'Extend trial' }).click();
  await dialog.getByLabel('Reason').fill('Launch partner');
  await dialog.getByRole('button', { name: 'Extend trial' }).click();
  await expect(page.getByText('Trial extended')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/admin-salon.png`, fullPage: true });
});

for (const [lang, dir] of [['en', 'ltr'], ['ur', 'rtl']] as const) {
  for (const width of [360, 1280]) {
    test(`every screen fits at ${width}px in ${lang}`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 800 });
      await context.addCookies([{ name: 'lang', value: lang, url: test.info().project.use.baseURL! }]);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      for (const path of ['/', '/signup', '/login', '/forgot', '/b/demo-lahore', '/admin']) {
        await page.goto(path, { waitUntil: 'networkidle' });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await noSidewaysScroll(page);
      }
      await page.goto('/login');
      await page.locator('[name=email]').fill('owner@lahore.example');
      await page.locator('[name=password]').fill('demo-password-123');
      await page.locator('form button[type=submit]').click();
      await page.waitForURL(/\/app\/[0-9a-f-]{36}/);
      const root = page.url();
      for (const path of ['', '/calendar', '/queue', '/customers', '/services', '/staff', '/payments', '/reports', '/subscription', '/commission', '/settings']) {
        // The live connection stays open, so the network never goes idle here.
        await page.goto(root + path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForTimeout(700);
        await noSidewaysScroll(page);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${lang}-${width}${path.replace('/', '-') || '-overview'}.png`, fullPage: true });
      }
      if (process.env.SHOTS) {
        for (const [n, path] of [['home', '/'], ['book', '/b/demo-lahore']] as const) {
          await page.goto(path, { waitUntil: 'networkidle' });
          if (n === 'book') for (const i of [3, 4]) await page.getByRole('checkbox').nth(i).check();
          await page.screenshot({ path: `${process.env.SHOTS}/${lang}-${width}-${n}.png`, fullPage: true });
        }
      }
      expect(problems).toEqual([]);
    });
  }
}
