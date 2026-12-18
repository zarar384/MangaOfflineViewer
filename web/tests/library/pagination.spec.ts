import { expect, test, type Page } from '../app';
import { DB_NAME } from '../../src/app/core/db.config';

const screens = [
  [320, 568], [390, 844],                       // Narrow phones
  [568, 320], [640, 360], [844, 390], [915, 412], // Landscape
  [1366, 768], [1920, 1080]                    // Desktop
] as const;

// Only the titles affect pagination. Skip images and chapters so even a
// 100-page library stays small and the app still calculates the page count.
async function createLibrary(page: Page, count: number) {
  await page.evaluate(async ({ dbName, count }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const tx = db.transaction('tabs', 'readwrite');
    const tabs = tx.objectStore('tabs');
    for (let id = 1; id <= count; id++) {
      tabs.add({ id, name: 'Book ' + id, mode: 'single', createdAt: id, updatedAt: id });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, { dbName: DB_NAME, count });
  await page.reload();
  await expect(page.locator('.card').first()).toBeVisible({ timeout: 30000 });
}

const selectButton = '.library-mode-actions button:first-child';

// A button can be visible to Playwright even when part of it is off screen.
// Check each button, including the first and last numbers after wrapping.
async function checkControls(page: Page) {
  const controls = page.locator([
    '.pagination-controls button:visible',
    '.pagination-compact-summary:visible',
    '.pagination-select',
    '.selection-exit',
    '.selection-action-bar button'
  ].join(', '));

  await expect(page.locator('.pagination-select')).toBeVisible();
  await expect.poll(() => controls.evaluateAll(elements => {
    return elements.filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.left < -1 || rect.top < -1 ||
        rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1;
    }).map(el => el.className + ' ' + el.textContent?.trim());
  }), { message: 'Controls outside the viewport' }).toEqual([]);
}

// A middle page can show both ellipses and both end buttons.
// Page 5 of 33 originally pushed Save ZIP off the right edge at 568 × 320.
for (const { pages, perPage, positions } of [
  { pages: 2, perPage: 10, positions: [1, 2] },
  { pages: 7, perPage: 50, positions: [1, 4, 7] },
  { pages: 33, perPage: 10, positions: [1, 5, 33] },
  { pages: 100, perPage: 10, positions: [1, 5, 100] }
]) {
  test(`Keep pagination on screen with ${pages} pages and ${perPage} titles per page`, async ({ page }) => {
    // WebKit can take several seconds to read hundreds of titles on each page change.
    test.setTimeout(pages === 100 ? 180000 : 90000);
    await createLibrary(page, pages * perPage);
    if (perPage !== 10) {
      await page.locator('.pagination-select').selectOption({ label: String(perPage) });
    }
    await expect(page.locator('.card')).toHaveCount(perPage, { timeout: 20000 });

    for (const number of positions) {
      // Navigate at full width. Compact mode only has the previous and next buttons.
      await page.setViewportSize({ width: 1366, height: 768 });
      if (number !== 1) {
        await page.locator('.pagination-pages').getByRole('button', { name: String(number), exact: true }).click();
      }
      const active = page.locator('.pagination-button.active');
      await expect(active).toHaveText(String(number), { timeout: 25000 });
      await expect(page.locator('.library-refreshing')).toBeHidden({ timeout: 25000 });

      for (const selecting of [false, true]) {
        if (selecting) await page.locator(selectButton).click();
        for (const [width, height] of screens) {
          const mode = selecting ? 'Selection' : 'Library';
          await test.step(`${mode}, page ${number}, ${width} × ${height}`, async () => {
            await page.setViewportSize({ width, height });
            // Check the current page in whichever layout is actually displayed.
            if (selecting && width <= 640) {
              const summary = page.locator('.pagination-compact-summary');
              await expect(summary).toBeVisible();
              await expect(summary).toHaveText(`${number} / ${pages}`);
            } else {
              await expect(active).toBeVisible();
            }
            await checkControls(page);
          });
        }
      }
      await page.locator('.selection-exit').click();
      await expect(active).toHaveText(String(number));
    }
  });
}

for (const perPage of [10, 50]) {
  test(`Keep selection controls in place while scrolling ${perPage} cards`, async ({ page }) => {
    // Run all eight screen sizes in one session so resizing keeps the scroll state.
    test.slow();
    await createLibrary(page, perPage * 2);
    await page.locator(selectButton).click();
    if (perPage !== 10) {
      await page.locator('.pagination-select').selectOption({ label: String(perPage) });
    }
    await expect(page.locator('.card-selection-checkbox')).toHaveCount(perPage);

    for (const [width, height] of screens) {
      await test.step(`Scroll the library at ${width} × ${height}`, async () => {
        await page.setViewportSize({ width, height });
        const list = page.locator('.home-content');
        const actions = page.locator('.selection-action-bar');
        const search = page.locator('molv-search input');
        await expect(actions).toBeInViewport({ ratio: 1 });
        await expect(search).toBeInViewport();

        // On short screens the toolbars used to take up the entire viewport.
        // Leave enough space to reach the checkbox on the first card.
        await list.evaluate(el => el.scrollTop = 0);
        await expect(list.locator('input[type=checkbox]').first()).toBeInViewport({ ratio: 1 });
        const initialTop = await actions.evaluate(el => el.getBoundingClientRect().top);

        for (const fraction of [0.5, 1]) {
          await list.evaluate((el, fraction) => {
            el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction;
          }, fraction);
          await expect(actions).toBeInViewport({ ratio: 1 });
          await expect(search).toBeInViewport();
          await expect(page.locator('.pagination-select')).toBeInViewport({ ratio: 1 });
          const top = await actions.evaluate(el => el.getBoundingClientRect().top);
          expect(Math.abs(top - initialTop)).toBeLessThanOrEqual(1);
        }

        // A fixed footer can cover the end of the last card even at maximum scroll.
        const last = list.locator('.card').last();
        await expect(last).toBeInViewport();
        const bottom = await last.evaluate(el => el.getBoundingClientRect().bottom);
        const footer = await page.locator('.home-bottom').evaluate(el => el.getBoundingClientRect().top);
        expect(bottom).toBeLessThanOrEqual(footer + 1);
      });
    }
  });
}

test('Change pages and keep the search query when leaving selection mode', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await createLibrary(page, 33);
  await page.locator(selectButton).click();
  const summary = page.locator('.pagination-compact-summary');
  await expect(summary).toHaveText('1 / 4');
  await page.locator('.pagination-button.next').click();
  await expect(summary).toHaveText('2 / 4');
  await page.locator('.pagination-button.prev').click();
  await expect(summary).toHaveText('1 / 4');

  // Use one unique title so the search result also verifies the page count.
  const search = page.locator('molv-search input');
  await search.fill('Book 33');
  await expect(page.locator('.card .title')).toHaveText(['Book 33']);
  await expect(summary).toHaveText('1 / 1');
  await page.locator('.selection-exit').click();
  await expect(search).toHaveValue('Book 33');
  await expect(page.locator('.card-open')).toBeEnabled();
  await expect(page.locator('.card-selection-checkbox')).toHaveCount(0);
});
