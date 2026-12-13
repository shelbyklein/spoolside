import { test, expect } from '@playwright/test';
import { mockFarm, LIVE } from './mock-farm';

// Every line item on an order is visible: no "+1 more". Order #5107 has a 2× PlayCase and a replacement-parts line.
for (const [w, h, phone] of [[1440, 900, false], [428, 926, true]] as const) {
  test(`every item on an order is shown at ${w}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block', isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await mockFarm(page);
    await page.goto(LIVE + '/orders');
    if (phone) await page.getByRole('button', { name: 'Open order #5107' }).click();
    const row = page.locator('.order-contents').filter({ hasText: 'Replacement Parts - Classic' });
    await expect(row).toContainText('iPhone 16 Pro Max · Teal');
    await expect(row).toContainText('×2');
    await expect(row).not.toContainText('more');
    await expect(row).not.toContainText('No variant details');
    await expect(page.getByText(/^\+\d+ more$/)).toHaveCount(0);
    // The one-line summaries (phone Orders headers, the Overview) name every item too.
    if (phone) await expect(page.getByRole('button', { name: 'Close order #5107' })).toContainText('iPhone 16 Pro Max · Teal ×2 + Replacement Parts - Classic');
    else {
      await page.goto(LIVE + '/overview');
      await expect(page.getByRole('region', { name: 'PlayCase orders overview' })).toContainText('iPhone 16 Pro Max · Teal ×2 + Replacement Parts - Classic');
    }
    await context.close();
  });
}

// A baggie of replacement parts is put together by hand: it's ticked off on the order, never printed.
test('a hand-assembled item is a checklist line to tick off, with no Print button', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const { calls } = await mockFarm(page);
  await page.goto(LIVE + '/orders');
  const row = page.getByRole('article', { name: 'Order #5107' });
  const line = row.getByRole('listitem').filter({ hasText: 'Replacement Parts - Classic' });
  await expect(line).toContainText('Put together');
  await expect(line.getByRole('button')).toHaveCount(0);
  // The box follows the server's answer; the mock only acknowledges, so check the request it sends.
  await line.getByRole('checkbox', { name: 'Replacement Parts - Classic put together' }).click();
  await expect.poll(() => calls.find((c) => c.path === '/api/orders/o-5107/pieces')?.body).toEqual({ assetId: 'item:i2', done: 1 });
  // It never shows in the print queue.
  await page.goto(LIVE + '/queue');
  await expect(page.getByRole('region', { name: 'Order print queue' })).not.toContainText('Replacement Parts');
  await context.close();
});

// A PlayPad has no phone: its line names the product with its colour, not just "Grey".
test('a product without a phone is named with its colour', async () => {
  const { itemLine } = await import('../src/OrderContents');
  const base = { id: '1', quantity: 1, variant: 'Color: Grey', phone: '', parts: [] } as never;
  expect(itemLine({ ...(base as object), name: 'PlayPad', colorway: 'Grey' } as never)).toBe('PlayPad · Grey');
  expect(itemLine({ ...(base as object), name: 'PlayCase', phone: 'iPhone 13', colorway: 'Blue' } as never)).toBe('iPhone 13 · Blue');
});

test('checking a green case saves only the green line of a two-colour order', async ({ page }) => {
  const { farm, calls } = await mockFarm(page);
  const order = farm.workspace.orders.find(o => o.id === 'o-5107')!;
  const items = ['Blue', 'Green'].map((colorway, index) => ({ ...order.items[0], id: String(index), colorway, quantity: 1 }));
  const printPlan = items.map((_, index) => ({
    key: index + ':case', label: 'case', done: false, next: null,
    pieces: [{ assetId: 'case', creditId: index ? 'green-case' : 'case', name: 'Case', needed: 1, done: 0, plates: [] }],
  }));
  Object.assign(order, { items, printPlan });
  await page.goto(LIVE + '/orders');
  const row = page.getByRole('article', { name: 'Order #5107' });
  await expect(row.getByLabel('Case · Blue printed')).toBeVisible();
  await row.getByLabel('Case · Green printed').click();
  await expect.poll(() => calls.filter(c => c.path.endsWith('/pieces')).map(c => c.body)).toEqual([{assetId:'green-case',done:1}]);
});
