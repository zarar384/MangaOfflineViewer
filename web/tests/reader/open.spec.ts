import { createManga, expect, expectPosition, image, openChapter, test } from './reader';

test('1] Page height in scroll mode stays the same after loading', async ({ page }) => {
  await createManga(page, [60]);
  await openChapter(page, 1);
  await expectPosition(page, 1);

  // Pick a page beyond the preload range. If its height changes when src is set,
  // all pages below it will shift.
  const target = image(page, 50);
  await expect(target).toBeAttached();
  await expect(target).not.toHaveAttribute('src');
  expect(await target.evaluate(img => img.style.aspectRatio)).toBe('400 / 600');
  const before = await target.evaluate(img => img.getBoundingClientRect().height);
  expect(before).toBeGreaterThan(0);
  await target.evaluate(img => img.scrollIntoView());
  await expect(target).toHaveJSProperty('naturalHeight', 600);
  const after = await target.evaluate(img => img.getBoundingClientRect().height);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(0.5);
});

for (const mode of ['page', 'horizontal', 'dual'] as const) {
  test(`1] Do not set aspect-ratio for scroll mode in ${mode}`, async ({ page }) => {
    await createManga(page, [5], { mode });
    await openChapter(page, 1);
    await expect(page.locator('.reader-container')).toHaveClass(new RegExp(mode + '-mode'));
    await expect(image(page, 1)).toHaveJSProperty('naturalWidth', 400);
    expect(await image(page, 1).evaluate(img => img.style.aspectRatio)).toBe('');
  });
}

test('2] Open the selected page at the top of the reading area', async ({ page }) => {
  await createManga(page, [24, 24], { mixedHeights: true });
  await openChapter(page, 2, 10);
  // Wait for the previous chapter to load. After pages are prepended, page 10
  // of the second chapter should remain just below the reader toolbar.
  await expect(image(page, 24)).toBeAttached();
  await expectPosition(page, 34);
});

test('4] Preserve scrolling started immediately after opening a chapter', async ({ page }) => {
  await createManga(page, [24, 24]);
  // Scroll between the initial alignment and the second one in the next frame.
  // A regular click followed by scroll would make this browser-speed dependent.
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    Object.defineProperty(Element.prototype, 'scrollTop', {
      ...original,
      set(this: Element, value: number) {
        original.set!.call(this, value);
        if (!this.matches('.reader-container.scroll-mode')) return;
        const target = this.querySelector('[data-page-id="34"]');
        if (!target || Math.abs(target.getBoundingClientRect().top - this.getBoundingClientRect().top) > 1) return;
        Object.defineProperty(Element.prototype, 'scrollTop', original);
        requestAnimationFrame(() => this.scrollBy(0, 120));
      }
    });
  });
  await openChapter(page, 2, 10);
  await expect(image(page, 24)).toBeAttached();
  await expect(image(page, 34)).toHaveJSProperty('naturalHeight', 600);
  await expect.poll(() => image(page, 34).evaluate(img => {
    const top = img.closest('.reader-container')!.getBoundingClientRect().top;
    return Math.abs(top - img.getBoundingClientRect().top - 120);
  })).toBeLessThanOrEqual(1);
});
