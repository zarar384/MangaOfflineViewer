import { createManga, expect, expectPosition, image, openChapter, scrollToPosition, test, waitForReaderFrames } from './reader';

test('3] Preserve scroll position in both directions as the virtual window moves', async ({ page }) => {
  test.slow();
  // 222 pages > 120 in the DOM. Open the middle so the window moves in both directions.
  await createManga(page, [222]);
  await openChapter(page, 1, 100);
  await expectPosition(page, 100);

  const reader = page.locator('.reader-container');
  for (const delta of [420, -420]) {
    const result = await reader.evaluate(async (container, delta) => {
      // scrollTop resets when pages are removed from the top.
      // Calculate the position from the chapter start using the first image ID and page spacing.
      function position() {
        const [first, second] = container.querySelectorAll<HTMLImageElement>('.reader-img');
        const id = Number(first.dataset.pageId);
        const top = first.getBoundingClientRect().top;
        const step = second.getBoundingClientRect().top - top;
        return { id, y: (id - 1) * step + container.getBoundingClientRect().top - top };
      }

      const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
      const start = position();
      const steps = 85;
      for (let i = 0; i < steps; i++) {
        await frame();
        container.scrollBy(0, delta);
      }
      // Let scroll handling run and compensate for the shift after the DOM update.
      await frame();
      await frame();
      const end = position();
      return { start, end, expected: delta * steps };
    }, delta);

    expect(result.end.id, 'The window should move').not.toBe(result.start.id);
    expect(Math.abs(result.end.y - result.start.y - result.expected)).toBeLessThanOrEqual(1);
    expect(await reader.evaluate(el => el.style.getPropertyValue('overflow-anchor'))).toBe('');
  }
  await expectPosition(page, 100);
});

for (const size of [1, 2, 4]) {
  test(`5] Traverse chapters 4 -> 1 -> 7, with ${size} pages per chapter`, async ({ page }) => {
    await createManga(page, Array(7).fill(size));
    await openChapter(page, 4);
    // In a short chapter, adjacent pages may be visible before the chapter changes.
    // Reach both ends to verify that loading is repeated in both directions.
    for (const chapter of [3, 2, 1, 2, 3, 4, 5, 6, 7]) {
      const first = image(page, (chapter - 1) * size + 1);
      await expect(first).toBeAttached();
      await waitForReaderFrames(page);
      await first.evaluate(img => img.scrollIntoView());
      await expect(first).toHaveJSProperty('naturalWidth', 400);
      await expect(first).toBeInViewport();
      await expect(page.locator('.reader-hud .chapter-label')).toContainText(String(chapter));
    }
  });
}

for (const withoutSizes of [false, true]) {
  const title = withoutSizes ? 'legacy manga without dimensions' : 'pages of different heights';
  test(`6] Preserve the page and position within it after rotation, ${title}`, async ({ page }) => {
    await createManga(page, [12], { withoutSizes, mixedHeights: !withoutSizes });
    await openChapter(page, 1);
    const target = image(page, 4);
    await expect(target).toHaveJSProperty('naturalWidth', 400);
    if (withoutSizes) expect(await target.evaluate(img => img.style.aspectRatio)).toBe('');

    const portrait = page.viewportSize()!;
    const landscape = { width: portrait.height, height: portrait.width };
    // Image height changes after rotation. Compare the relative position rather than the old scrollTop.
    for (const [progress, viewport] of [[0.65, landscape], [0.25, portrait]] as const) {
      const actual = await scrollToPosition(page, 4, progress);
      await page.setViewportSize({ ...page.viewportSize()!, height: page.viewportSize()!.height - 80 });
      await expectPosition(page, 4, actual);
      await page.setViewportSize(viewport);
      await expectPosition(page, 4, actual);
    }
  });
}
