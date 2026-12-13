import { expect, test as base, type Page } from '@playwright/test';
import { resolve, sep } from 'node:path';
import { DB_NAME } from '../../src/app/core/db.config';

export { expect };

// Use a clean profile for every test. Serve the prebuilt app from dist
// to avoid running a server or depending on external fonts.
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const dist = resolve('dist/MangaOfflineViewerAngular/MangaOfflineViewer');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.fulfill({ status: 204 });
      const file = resolve(dist, url.pathname.slice(1) || 'index.html');
      if (!file.startsWith(dist + sep)) return route.abort();
      return route.fulfill({ path: file });
    });

    await page.goto('/');
    // Wait until the app creates the database and opens an empty library.
    await expect(page.locator('p.library-state')).toBeVisible();
    await use(page);
    expect(errors, 'Browser application errors').toEqual([]);
  }
});

interface MangaOptions {
  mode?: 'scroll' | 'page' | 'horizontal' | 'dual';
  single?: boolean;
  mixedHeights?: boolean;
  withoutSizes?: boolean;
  chapterOrder?: 'missing' | 'legacy';
}

// [3, 5] -> two chapters. The first has IDs 1..3, and the second has IDs 4..8.
// For single mode, pass one number in the array and do not add chapters.
export async function createManga(page: Page, sizes: number[], options: MangaOptions = {}) {
  await page.evaluate(async ({ dbName, sizes, options }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const canvas = document.createElement('canvas');
    const now = Date.now();
    const tx = db.transaction(['tabs', 'chapters', 'pages'], 'readwrite');
    tx.objectStore('tabs').add({
      id: 1, name: 'Reader', mode: options.single ? 'single' : 'chapters',
      createdAt: now, updatedAt: now, preview: canvas.toDataURL()
    });

    let id = 0;
    for (const [index, count] of sizes.entries()) {
      const chapterId = options.single ? null : index + 1;
      if (chapterId !== null) {
        tx.objectStore('chapters').add({
          id: chapterId, tabId: 1, title: 'Chapter ' + chapterId,
          order: chapterId, createdAt: now, updatedAt: now
        });
      }
      for (let order = 1; order <= count; order++) {
        id++;
        const width = 400;
        const height = options.mixedHeights ? [350, 600, 1080, 430, 810][id % 5] : 600;
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d')!.fillText('Page ' + id, 20, 40);
        tx.objectStore('pages').add({
          id, tabId: 1, chapterId, order, name: id + '.png', src: canvas.toDataURL(),
          chapterOrder: options.chapterOrder === 'missing' ? undefined
            : options.chapterOrder === 'legacy' ? -1 : chapterId ?? -1,
          ...(options.withoutSizes ? {} : { width, height })
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();

    localStorage.setItem('ui-state', JSON.stringify({
      readerMode: options.mode ?? 'scroll',
      selectedMangaId: options.single ? null : 1,
      viewMode: options.single ? 'home' : 'chapters'
    }));
  }, { dbName: DB_NAME, sizes, options });
  await page.reload();
}

export async function openChapter(page: Page, chapter: number, number?: number) {
  const item = page.locator('.chapter-item').nth(chapter - 1);
  if (number === undefined) {
    await item.locator('.chapter-header .molv-btn-pink').click();
  } else {
    await item.locator('.arrow').click();
    await item.locator('.page-item').nth(number - 1).click();
  }
}

export function image(page: Page, id: number) {
  return page.locator(`.reader-img[data-page-id="${id}"]`);
}

// After prepending, the reader compensates for the shift and clears isPrepending
// over two frames. This lets the position update after scrolling during that time.
export async function waitForReaderFrames(page: Page) {
  await page.evaluate(async () => {
    const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
    await frame();
    await frame();
  });
}

export async function scrollToPosition(page: Page, id: number, progress: number) {
  // With known dimensions, the page may be outside the preload range before scrolling.
  await image(page, id).evaluate((img, progress) => {
    const reader = img.closest('.reader-container')!;
    const rect = img.getBoundingClientRect();
    reader.scrollBy(0, rect.top - reader.getBoundingClientRect().top + rect.height * progress);
  }, progress);
  await waitForReaderFrames(page);
  return expectPosition(page, id, progress);
}

// Check the image's actual position. The HUD may show an adjacent page
// if that page occupies more of the screen.
export async function expectPosition(page: Page, id: number, progress = 0) {
  const target = image(page, id);
  await expect(target).toHaveJSProperty('naturalWidth', 400);
  const position = () => target.evaluate(img => {
    const top = img.closest('.reader-container')!.getBoundingClientRect().top;
    const rect = img.getBoundingClientRect();
    return { offset: top - rect.top, height: rect.height };
  });

  await expect.poll(async () => {
    const { offset, height } = await position();
    return Math.abs(offset - height * progress);
  }, { message: `Page ${id}, position ${progress * 100}% of its height` }).toBeLessThanOrEqual(1.5);

  // The browser rounds scrollTop. After rotation or reopening,
  // compare with the position where scrolling actually stopped.
  const { offset, height } = await position();
  return offset / height;
}
