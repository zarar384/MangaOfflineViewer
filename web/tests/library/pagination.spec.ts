import { expect, test, type Page } from '../app';
import { createLibrary, selectButton } from './library';

const screens = [
  [320, 568], [360, 800], [390, 844], [430, 932], // Narrow phones
  [568, 320], [640, 360], [844, 390], [915, 412], // Landscape
  [768, 1024], [1024, 768], [1366, 768], [1920, 1080] // Tablets and desktops
] as const;

// Check the actual edges. A partially clipped button still counts as visible.
async function checkControls(page: Page, selecting: boolean, current: number) {
  const panel = page.locator('.pagination-controls');
  await expect.poll(() => panel.evaluate((el, { selecting, current }) => {
    const rect = el.getBoundingClientRect();
    const row = Array.from(el.querySelectorAll('.pagination-main button, .pagination-ellipsis, select'));
    const actions = Array.from(el.querySelectorAll('.pagination-actions button'));
    const errors: string[] = [];
    if (getComputedStyle(el).position !== 'fixed' || rect.left < -1 || rect.right > innerWidth + 1 ||
        rect.top < 0 || rect.bottom > innerHeight + 1) errors.push('Panel outside the viewport');

    const active = el.querySelector('.pagination-button.active');
    if (active?.textContent?.trim() !== String(current)) errors.push('Wrong current page');
    const numbers = Array.from(el.querySelectorAll('.pagination-pages button'), button => Number(button.textContent));
    if (numbers.some((value, i) => i > 0 && value <= numbers[i - 1])) errors.push('Duplicate or unordered numbers');
    const first = row[0].getBoundingClientRect();
    const select = row[row.length - 1].getBoundingClientRect();
    let right = rect.left;
    for (const control of row) {
      const box = control.getBoundingClientRect();
      if (!box.width || box.left < right - 1 || box.right > rect.right ||
          box.top >= first.bottom || box.bottom <= first.top) {
        errors.push('Wrapped or overlapping control: ' + control.outerHTML.slice(0, 100));
      }
      right = box.right;
    }

    if (selecting) {
      const [remove, save] = actions.map(button => button.getBoundingClientRect());
      if (!remove.width || !save.width || remove.right > save.left || save.right > rect.right + 1 ||
          save.bottom > rect.bottom + 1) errors.push('Actions outside the panel');
      if (innerWidth > 960) {
        if (remove.left < select.right || remove.top >= select.bottom) errors.push('Actions must follow the select');
      } else if (remove.top < select.bottom || Math.abs(remove.left - first.left) > 2 ||
                 Math.abs(save.right - select.right) > 2 || Math.abs(remove.width - save.width) > 2) {
        errors.push('The second row must align with Prev and the select');
      }
    }
    return errors;
  }, { selecting, current })).toEqual([]);
}

// A middle page can show both ellipses and both end buttons.
// Page 5 of 33 originally pushed Save ZIP off the right edge at 568 × 320.
for (const { pages, perPage, positions } of [
  { pages: 2, perPage: 10, positions: [1, 2] },
  { pages: 7, perPage: 50, positions: [1, 4, 7] },
  { pages: 33, perPage: 10, positions: [1, 5, 33] },
  { pages: 100, perPage: 10, positions: [1, 5, 100, 98] }
]) {
  test(`Keep pagination on screen with ${pages} pages and ${perPage} titles per page`, async ({ page }) => {
    // WebKit can take several seconds to read hundreds of titles on each page change.
    test.setTimeout(pages === 100 ? 240000 : 120000);
    await createLibrary(page, pages * perPage);
    if (perPage !== 10) {
      await page.locator('.pagination-select').selectOption({ label: String(perPage) });
    }
    await expect(page.locator('.card')).toHaveCount(perPage, { timeout: 20000 });

    for (const number of positions) {
      // Use the full row to reach the next test page before resizing.
      await page.setViewportSize({ width: 1366, height: 768 });
      if (number !== 1) {
        await page.locator('.pagination-pages').getByRole('button', { name: String(number), exact: true }).click();
      }
      const active = page.locator('.pagination-button.active');
      await expect(active).toHaveText(String(number), { timeout: 25000 });
      await expect(page.locator('.library-refreshing')).toBeHidden({ timeout: 25000 });

      for (const selecting of [false, true]) {
        if (selecting) {
          await page.locator(selectButton).click();
          await expect(page.locator('.pagination-controls .pagination-actions button')).toHaveCount(2);
        }
        for (const [width, height] of screens) {
          const mode = selecting ? 'Selection' : 'Library';
          await test.step(`${mode}, page ${number}, ${width} × ${height}`, async () => {
            await page.setViewportSize({ width, height });
            await expect(active).toBeVisible();
            await expect(page.locator('.pagination-select')).toBeVisible();
            if (selecting) await expect(page.locator('.selection-exit')).toBeInViewport({ ratio: 1 });
            await checkControls(page, selecting, number);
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
    // Run all screen sizes in one session so resizing keeps the scroll state.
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
        const actions = page.locator('.pagination-actions');
        const search = page.locator('molv-search input');
        await expect(actions).toBeInViewport({ ratio: 1 });
        await expect(search).toBeInViewport();

        // On short screens the toolbars used to take up the entire viewport.
        // Leave enough space to reach the checkbox on the first card.
        await list.evaluate(el => el.scrollTop = 0);
        await expect(list.locator('input[type=checkbox]').first()).toBeInViewport({ ratio: 1 });
        // Wait for the opening transition before comparing positions during scroll.
        await actions.evaluate(async el => {
          await Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished));
        });
        const initialTop = await actions.evaluate(el => el.getBoundingClientRect().top);

        for (const fraction of [0.5, 1]) {
          await list.evaluate((el, fraction) => {
            el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction;
          }, fraction);
          await expect(actions).toBeInViewport({ ratio: 1 });
          await expect(search).toBeInViewport();
          await expect(page.locator('.pagination-select')).toBeInViewport({ ratio: 1 });
          const top = await actions.evaluate(el => el.getBoundingClientRect().top);
          expect(Math.abs(top - initialTop)).toBeLessThanOrEqual(2);
        }

        // A fixed footer can cover the end of the last card even at maximum scroll.
        const last = list.locator('.card').last();
        await expect(last).toBeInViewport();
        const bottom = await last.evaluate(el => el.getBoundingClientRect().bottom);
        const paginationTop = await page.locator('.pagination-controls').evaluate(el => el.getBoundingClientRect().top);
        expect(bottom).toBeLessThanOrEqual(paginationTop + 1);
      });
    }
  });
}

test('Change pages and keep the search query when leaving selection mode', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await createLibrary(page, 33);
  await page.locator(selectButton).click();
  const active = page.locator('.pagination-button.active');
  await expect(active).toHaveText('1');
  await page.locator('.pagination-button.next').click();
  await expect(active).toHaveText('2');
  await page.locator('.pagination-button.prev').click();
  await expect(active).toHaveText('1');

  // Use one unique title so the search result also verifies the page count.
  const search = page.locator('molv-search input');
  await search.fill('Book 33');
  await expect(page.locator('.card .title')).toHaveText(['Book 33']);
  await expect(active).toHaveText('1');
  await expect(page.locator('.pagination-pages button')).toHaveCount(1);
  await page.locator('.selection-exit').click();
  await expect(search).toHaveValue('Book 33');
  await expect(page.locator('.card-open')).toBeEnabled();
  await expect(page.locator('.card-selection-checkbox')).toHaveCount(0);
});

test('Keep the last card above the floating panel in the ordinary library', async ({ page }) => {
  await createLibrary(page, 40);
  await page.locator('.pagination-select').selectOption({ label: '50' });
  await expect(page.locator('.card')).toHaveCount(40);
  for (const [width, height] of screens) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator('.home-content').evaluate(list => {
      list.scrollTop = list.scrollHeight;
      const last = list.querySelector('.card:last-child')!;
      const panel = document.querySelector('.pagination-controls')!;
      return panel.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
    })).toBeGreaterThan(0);
  }
});

test('Restore page numbers when the navigation row has room again', async ({ page }) => {
  await createLibrary(page, 100);
  await page.setViewportSize({ width: 1366, height: 768 });
  const panel = page.locator('.pagination-controls');
  const buttons = panel.locator('.pagination-pages button');
  await buttons.getByText('5', { exact: true }).click();
  await expect(panel.locator('.active')).toHaveText('5');
  await expect(buttons).toHaveCount(7);
  // Resizing from the mobile viewport starts a min-width transition.
  await panel.evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
  });
  const original = await panel.boundingBox();
  await page.locator(selectButton).click();

  // Check both sides of each layout change. Keep page 5 even if it is the only number left.
  for (const width of [961, 960, 769, 768, 481, 480, 320, 290, 260, 240, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    await checkControls(page, true, 5);
    if (width === 240) await expect(buttons).toHaveCount(1);
  }
  await expect(buttons).toHaveCount(7);
  await page.locator('.selection-exit').click();
  await expect.poll(() => panel.boundingBox()).toEqual(original);
});

test('Keep bulk actions without a fake page when search finds nothing', async ({ page }) => {
  await createLibrary(page, 2);
  await page.locator(selectButton).click();
  await page.locator('.card').first().click();
  await page.locator('molv-search input').fill('Missing title');
  await expect(page.locator('p.library-state')).toBeVisible();
  await expect(page.locator('.pagination-main')).toBeHidden();
  await expect(page.locator('.pagination-actions button:visible')).toHaveCount(2);
  await expect(page.locator('.selection-count strong')).toHaveText('1');
});
