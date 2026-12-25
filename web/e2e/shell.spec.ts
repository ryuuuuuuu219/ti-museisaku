import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('boots, paints Canvas and captures a screenshot', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page).toHaveTitle('反応TD — Webプレビュー');
  await expect(page.getByRole('heading', { name: '反応TD', exact: true })).toBeVisible();
  const canvas = page.locator('canvas');
  await expect(canvas).toHaveAttribute('data-rendered', 'true');
  const pixels = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('Not a canvas');
    const c = element.getContext('2d'); if (!c) throw new Error('No 2D context');
    return { background: Array.from(c.getImageData(0, 0, 1, 1).data), tower: Array.from(c.getImageData(element.width / 2 + 10, element.height / 2, 1, 1).data) };
  });
  expect(pixels.background).toEqual([16, 26, 35, 255]);
  expect(pixels.tower).not.toEqual(pixels.background);
  await expect.poll(async () => Number(await canvas.getAttribute('data-tick'))).toBeGreaterThan(0);
  await mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/battlefield.png', fullPage: true });
  await testInfo.attach('battlefield', { path: 'artifacts/battlefield.png', contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(canvas).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
