import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const run = Date.now().toString().slice(-7);
const email = `owner${run}@example.com`;
const slug = `e2e-${run}`;

const noSidewaysScroll = (page: Page) =>
  expect(page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).resolves.toBeLessThanOrEqual(1);

test('owner opens a salon, a customer books, reception completes it', async ({ page, browser }) => {
  await page.goto('/');
  // The phone on the homepage really works.
  const phoneDemo = page.getByRole('group', { name: 'A working example of the Today screen' });
  await phoneDemo.getByRole('button', { name: 'Start' }).click();
  await phoneDemo.getByRole('button', { name: 'Finish' }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/try-it.png`, fullPage: true });
  await phoneDemo.getByRole('button', { name: /^Received/ }).click();
  await expect(phoneDemo).toContainText('8,000');
  await page.getByRole('link', { name: 'Start 7 free days' }).first().click();
  await page.getByLabel('Your name').fill('Nadia Hussain');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();

  // A test site has no email, so the code is filled in.
  await expect(page.getByLabel('Code')).toHaveValue(/^\d{6}$/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/code.png` });
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.getByLabel('Salon name').fill('Test Salon');
  await page.getByLabel('Salon phone').fill(`0300 ${run}`);
  await page.getByLabel('City').fill('Karachi');
  await page.getByText('More options').click();
  await page.getByLabel('Booking link').fill(slug);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'When are you open?' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Sunday' }).check();
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel('Name', { exact: true }).first().fill('Hina');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Hina' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).nth(1).fill('Haircut');
  await page.getByText('More options').click();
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
  if (process.env.SHOTS) await phone.screenshot({ path: `${process.env.SHOTS}/book-details.png`, fullPage: true });
  await phone.getByRole('button', { name: /^Book 2:00/ }).click();
  await expect(phone.getByRole('heading', { name: 'You are booked' })).toBeVisible();
  await phone.getByRole('link', { name: 'View my booking' }).click();
  await phone.getByRole('button', { name: 'Choose another time' }).click();
  await phone.getByRole('button', { name: /^4:00\s?pm$/i }).click();
  await phone.getByRole('button', { name: 'Move appointment' }).click();
  await expect(phone.getByText('Your booking has moved')).toBeVisible();

  // Back at the desk: open the visit, start it, finish it, take the money.
  await page.reload();
  await page.getByRole('button', { name: /Sara Malik/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('4:00');
  await expect(dialog.getByRole('list', { name: 'Services' }).getByRole('listitem')).toHaveCount(3); // two services and the total
  await dialog.getByText('Details and history').click();
  await expect(dialog).toContainText('by the customer');
  await dialog.getByRole('button', { name: 'Start before the booked day' }).click();
  await dialog.getByRole('button', { name: 'Finish' }).click();
  // Discount and part payment while finishing. Two services at 1,500 and 500.
  await expect(dialog.getByRole('status')).toContainText('2,000');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/checkout.png` });
  await dialog.getByText('Discount or part payment').click();
  await dialog.getByLabel(/^Discount/).fill('200');
  await dialog.getByLabel(/^Amount received now/).fill('1,000');
  await dialog.getByRole('button', { name: 'Received Rs 1,000' }).click();
  await expect(dialog).toContainText('Write a short reason');
  await dialog.getByLabel(/^Reason for the discount/).fill('First visit');
  await dialog.getByRole('button', { name: 'Received Rs 1,000' }).click();
  await expect(dialog).toContainText('Partly paid');
  await dialog.getByRole('button', { name: 'Take payment' }).click();
  await dialog.getByRole('button', { name: 'JazzCash' }).click();
  await dialog.getByRole('button', { name: 'Received Rs 800' }).click();
  await expect(dialog.getByText('Paid', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Refund' }).first().click();
  await dialog.getByLabel('Amount (PKR)').fill('100');
  await dialog.getByLabel('Reason').fill('Waited too long');
  await dialog.getByRole('button', { name: 'Give refund' }).click();
  await expect(dialog).toContainText('Waited too long');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bill.png` });
  const receipt = page.context().waitForEvent('page');
  await dialog.getByRole('link', { name: 'Receipt' }).click();
  await expect((await receipt).getByText('1,800').first()).toBeVisible();
  await (await receipt).close();
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Desk booking with a duplicate warning.
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'New visit' }).click();
  await dialog.getByRole('button', { name: 'New customer' }).click();
  await dialog.getByLabel('Name').fill('Sara M');
  await dialog.getByLabel('Phone').fill('+92 333 7654321');
  await dialog.getByRole('button', { name: 'Add customer' }).click();
  await dialog.getByRole('button', { name: 'Use Sara Malik' }).click();
  await dialog.getByRole('button', { name: /^Haircut/ }).click();
  await dialog.getByRole('button', { name: /^Beard trim/ }).click();
  await dialog.getByRole('button', { name: /^12:00\s?pm$/i }).click();
  if (process.env.SHOTS) await dialog.screenshot({ path: `${process.env.SHOTS}/new-visit.png` });
  await dialog.getByRole('button', { name: /^Book 12:00/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Hina' }).getByRole('button')).toHaveCount(4);
  // Tapping an empty hour fills in the person and the time.
  await page.getByRole('list', { name: 'Hina' }).click({ position: { x: 60, y: 6 * 90 + 10 } });
  await expect(dialog.getByRole('button', { name: 'Choose a customer first' })).toBeDisabled();
  await dialog.getByRole('searchbox').fill('Sara');
  await dialog.getByRole('button', { name: /Sara Malik/ }).click();
  await dialog.getByRole('button', { name: /^Haircut/ }).click();
  await expect(dialog.getByRole('button', { name: /^Book \d/ })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Live queue: a second screen sees the change without reloading, and the customer follows on a phone.
  await page.getByRole('link', { name: 'Today' }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await expect(second.locator('[data-live=true]')).toBeVisible();
  const reply = page.waitForResponse((r) => r.url().endsWith('/queue') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'New visit' }).first().click();
  await dialog.getByRole('button', { name: 'Wait in line' }).click();
  await dialog.getByRole('searchbox').fill('0333 765');
  await dialog.getByRole('button', { name: /Sara Malik/ }).click();
  await dialog.getByRole('button', { name: /^Haircut/ }).click();
  await dialog.getByRole('button', { name: 'Give a number' }).click();
  const { token } = (await (await reply).json()) as { token: string };
  await expect(second.getByRole('region', { name: 'Waiting' })).toContainText('Sara Malik', { timeout: 5000 });
  await phone.goto(`/queue#${token}`);
  await expect(phone.getByText('You are next')).toBeVisible();
  await page.getByRole('region', { name: 'Waiting' }).getByRole('button', { name: /Sara Malik/ }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await dialog.getByRole('button', { name: 'Customer left' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(phone.getByText('You are no longer in the queue.')).toBeVisible({ timeout: 5000 });
  await second.close();

  // Commission rule.
  await page.getByRole('link', { name: 'Money' }).click();
  await page.getByRole('link', { name: 'Commission' }).click();
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Percent of the price').fill('40');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Everyone' })).toContainText('40%');

  // Reports agree with the till, and the customer's booking was announced.
  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByText('Money received', { exact: true }).locator('..')).toContainText('1,700');
  await page.getByRole('button', { name: /^Notifications/ }).filter({ visible: true }).click();
  await expect(dialog).toContainText('Sara Malik booked for');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Buying a plan with the test provider.
  await page.getByRole('link', { name: 'Salon', exact: true }).click();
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

/** Every word in the open window must stand out from what is behind it. */
async function readableWindow(page: Page) {
  const faint = await page.getByRole('dialog').evaluate((dialog) => {
    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (c: string) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data] as [number, number, number, number]; };
    const light = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    return [...dialog.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && (e as HTMLElement).offsetParent).flatMap((e) => {
      let back = [255, 255, 255];
      for (let p: Element | null = e; p && p !== dialog; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3] > 128) { back = c; break; } }
      const [a, b] = [light(rgba(getComputedStyle(e).color)), light(back)].sort((x, y) => y - x) as [number, number];
      const ratio = (a + 0.05) / (b + 0.05);
      return ratio < 4.5 ? [`${e.textContent!.trim().slice(0, 30)}: ${ratio.toFixed(1)}`] : [];
    });
  });
  expect(faint).toEqual([]);
}

test('an invited receptionist joins from the copied link', async ({ page, browser }) => {
  await page.goto('/demo');
  await page.getByRole('button', { name: /Salon owner/ }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url()}/settings/team`);
  await page.getByRole('button', { name: /^Invite/ }).click();
  const email = `desk-${run}@example.com`;
  await page.getByRole('dialog').getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  const link = await page.getByText(/\/invite#/).innerText();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/invite-link.png` });
  const desk = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  await desk.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await desk.getByRole('link', { name: 'Create account' }).click();
  await desk.getByLabel('Your name').fill('New Desk');
  await desk.getByLabel('Email').fill(email);
  await desk.getByLabel('Password').fill('correct horse battery');
  await desk.getByRole('button', { name: 'Create account' }).click();
  await desk.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(desk.getByRole('heading', { name: 'Today' })).toBeVisible();
  if (process.env.SHOTS) await desk.screenshot({ path: `${process.env.SHOTS}/invite-after.png` });
});

test('every window can be read, wherever it was opened from', async ({ page }) => {
  await page.goto('/demo');
  await page.getByRole('button', { name: /Salon owner/ }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  const root = page.url();
  const check = async (open: () => Promise<void>, shot?: string) => {
    await open();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(400);
    await readableWindow(page);
    if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` });
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  const press = (name: string | RegExp) => () => page.getByRole('button', { name }).filter({ visible: true }).first().click();
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(root);
    if (width === 360) await check(press('Your account'), 'win-account');
    await check(press(/^Notifications/), `win-notices-${width}`);
    await check(press('New visit'));
    await check(press('Finish'));
    await check(press(/^.?.?.?Rabia Saleem|Rabia Saleem/));
    for (const [path, name] of [['/customers', 'Add customer'], ['/services', 'Add service'], ['/staff', 'Add staff member'], ['/settings/team', /Invite/], ['/commission', 'Add rule'], ['/commission', 'Add a correction']] as const) {
      await page.goto(root + path);
      await check(press(name));
    }
  }
});

test('the demo opens as each person, with only their own places', async ({ page }) => {
  for (const [who, places] of [['Salon owner', 5], ['Receptionist', 4], ['Staff member', 3], ['Barber shop owner', 5]] as const) {
    await page.goto('/demo');
    await page.getByRole('button', { name: new RegExp(`^.?${who}|${who}`) }).first().click();
    await page.waitForURL(/\/app\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(page.getByRole('navigation').filter({ visible: true }).getByRole('link')).toHaveCount(places);
  }
});

for (const [lang, dir] of [['en', 'ltr'], ['ur', 'rtl']] as const) {
  for (const width of [360, 1280]) {
    test(`every screen fits at ${width}px in ${lang}`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 800 });
      await context.addCookies([{ name: 'lang', value: lang, url: test.info().project.use.baseURL! }]);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      for (const path of ['/', '/signup', '/login', '/forgot', '/b/demo-lahore', '/demo', '/admin']) {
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
      for (const path of ['', '/calendar', '/customers', '/payments', '/reports', '/commission', '/salon', '/services', '/staff', '/subscription', '/settings/hours', '/settings/booking', '/settings/payments', '/settings/team']) {
        // The live connection stays open, so the network never goes idle here.
        await page.goto(root + path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForTimeout(700);
        await noSidewaysScroll(page);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${lang}-${width}${path.replaceAll('/', '-') || '-today'}.png`, fullPage: true });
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
