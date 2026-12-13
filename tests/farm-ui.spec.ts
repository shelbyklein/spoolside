import { test, expect } from "@playwright/test";
import { mockFarm, LIVE } from "./mock-farm";
test.use({ serviceWorkers: "block", reducedMotion: "reduce" });
for (const width of [360, 390, 428, 820, 1440]) {
  test("Farm operations at " + width, async ({ page }) => {
    const height = width === 820 ? 1100 : width === 360 ? 800 : width === 1440 ? 900 : width === 390 ? 844 : 926;
    await page.setViewportSize({ width, height });
    const { calls } = await mockFarm(page);
    const shot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: "handoff/farm-review/" + width + "-" + name + ".png" });
    };
    await page.goto(LIVE + "/printers");
    await expect(page.locator(".printer-card")).toHaveCount(5);
    if (width < 500) {
      await expect(page.locator(".farm-strip strong")).toHaveCount(5);
      await expect(page.locator(".farm-strip button").last()).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".need-actions button").first()).toBeInViewport({ ratio: 1 });
      await page.locator(".farm-strip button").first().click();
      await expect(page.getByRole("dialog", { name: "Alder details" })).toBeVisible();
      await page.keyboard.press("Escape");
    }
    await shot("printers");
    await page.goto(LIVE + "/overview");
    await expect(page.locator(".needs-you")).toBeVisible();
    if (width < 500) {
      await expect(page.locator(".home-pill").nth(4)).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".need-actions button").first()).toBeInViewport({ ratio: 1 });
      for (const button of await page.locator(".need-actions button:visible").all()) {
        const box = (await button.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    }
    await shot("home");
    await page.goto(LIVE + "/orders");
    await page.getByRole("button", { name: /^Ready to ship/ }).click();
    await expect(page.locator(".orders-list article")).toHaveCount(1);
    await shot("orders");
    await page.goto(LIVE + "/library/sliced");
    const picker = page.getByLabel("Print layout");
    await expect(picker).toHaveValue(width <= 1150 ? "List" : "Grid");
    await expect(page.locator(".sliced-print").first()).toBeInViewport({ ratio: 1 });
    await shot("files");
    await picker.selectOption("Compact");
    await page.reload();
    await expect(picker).toHaveValue("Compact");
    await page.locator(".file-options summary").first().click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".file-options").first()).not.toHaveAttribute("open");
    await page.goto(LIVE + "/queue");
    await page.getByRole("button", { name: "Print case", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /Slot 2/ }).check();
    await expect(dialog.locator(".order-print-warn")).toContainText("yellow");
    await shot("slot");
    await page.keyboard.press("Escape");
    expect(calls.filter((c) => c.path.endsWith("/print"))).toHaveLength(0);
  });
}

test("a queue status opens the affected device without sending anything", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { farm, calls } = await mockFarm(page);
  const [first, second, third] = farm.workspace.printQueue;
  Object.assign(first.group!.pieces[0], {
    status: { label: "Bed held", action: "printer", printer: "mock-dogwood", name: "Dogwood", slot: 0 },
  });
  for (const piece of second.group!.pieces)
    Object.assign(piece, { status: { label: "No matching red TPU", action: "spools" } });
  Object.assign(third.group!.pieces[0], { status: { label: "Missing sliced plate", action: "library" } });
  await page.goto(LIVE + "/queue");
  const inspect = page.getByRole("button", { name: /Bed held.*Dogwood.*Slot 1/ });
  await expect(inspect).toBeVisible();
  await page.screenshot({ path: "handoff/farm-review/390-queue.png" });
  await inspect.click();
  await expect(page.getByRole("dialog", { name: "Dogwood details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /View spools/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Supplies" })).toBeVisible();
  expect(calls.filter((c) => c.path.endsWith("/print"))).toHaveLength(0);
});
