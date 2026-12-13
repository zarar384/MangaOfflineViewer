import { createManga, expect, expectPosition, image, openChapter, scrollToPosition, test, waitForReaderFrames } from './reader';

for (const { title, single, chapterOrder } of [
  { title: 'Single', single: true, chapterOrder: undefined },
  { title: 'Chapters', single: false, chapterOrder: undefined },
  { title: 'Legacy import, chapterOrder = -1', single: false, chapterOrder: 'legacy' },
  { title: 'Legacy import without chapterOrder', single: false, chapterOrder: 'missing' }
] as const) {
  test(`${title} - show progress and resume from the saved position`, async ({ page }) => {
    // Page 3 of the second chapter is page 6 of 12. Sorting only by order
    // would mix pages from older chapters and produce 8 of 12.
    await createManga(page, single ? [12] : [3, 6, 3], { single, chapterOrder });
    const card = page.locator('.card-open');
    if (single) {
      await card.click();
    } else {
      await openChapter(page, 2);
      // Wait for both adjacent chapters. Position updates in the reader are
      // temporarily blocked while pages are being prepended.
      await expect(image(page, 3)).toBeAttached();
      await expect(image(page, 10)).toBeAttached();
      await waitForReaderFrames(page);
    }

    await expectPosition(page, single ? 1 : 4);
    const savedPosition = await scrollToPosition(page, 6, 0.65);
    await page.locator('app-manga-navbar .home-btn').click();
    await expect(card.locator('.reading-progress')).toBeVisible();

    // Reload the library to retrieve the saved value from IndexedDB.
    await page.reload();
    const tip = card.locator('.reading-progress-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveCSS('opacity', '1');
    const numbers = (await tip.innerText()).match(/\d+/g)?.map(Number);
    expect(numbers).toEqual(single ? [6, 12] : [2, 3, 3, 6]);
    const fill = card.locator('.reading-progress-fill');
    expect(await fill.evaluate(el => parseFloat(el.style.width))).toBeCloseTo(6 / 12 * 100, 2);

    await card.click();
    if (!single) {
      await expect(page.locator('.chapter-item').nth(1)).toHaveAttribute('aria-current', 'true');
      await openChapter(page, 2);
    }
    await expectPosition(page, 6, savedPosition);
  });
}

test('4] Preserve the scroll position while prepending the previous chapter', async ({ page }) => {
  await createManga(page, [3, 6, 3]);
  // Wait until the previous chapter is added to the DOM. During the compensation frame,
  // scroll halfway through page 3 of the second chapter while position updates are blocked.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const reader = document.querySelector('.reader-container');
      if (!reader?.querySelector('[data-page-id="1"]')) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        const rect = reader.querySelector('[data-page-id="6"]')!.getBoundingClientRect();
        reader.scrollBy(0, rect.top - reader.getBoundingClientRect().top + rect.height / 2);
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await openChapter(page, 2);
  await expect(image(page, 1)).toBeAttached();
  await waitForReaderFrames(page);
  const position = await expectPosition(page, 6, 0.5);
  await page.locator('app-manga-navbar .home-btn').click();
  await expect(page.locator('.reading-progress-tip')).toContainText('3 / 6');
  await page.locator('.card-open').click();
  await openChapter(page, 2);
  await expectPosition(page, 6, position);
});
