import { expect, type Page } from '../app';
import { DB_NAME } from '../../src/app/core/db.config';

// Only the titles affect pagination. Skip images and chapters so even a
// 100-page library stays small and the app still calculates the page count.
export async function createLibrary(
  page: Page,
  count: number,
  options: { blurredId?: number; hideBlurred?: boolean } = {}
) {
  await page.evaluate(async ({ dbName, count, options }) => {
    if (options.hideBlurred) {
      const state = JSON.parse(localStorage.getItem('ui-state') ?? '{}');
      localStorage.setItem('ui-state', JSON.stringify({ ...state, hideBlurredContent: true }));
    }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const tx = db.transaction('tabs', 'readwrite');
    const tabs = tx.objectStore('tabs');
    for (let id = 1; id <= count; id++) {
      tabs.add({ id, name: 'Book ' + id, mode: 'single', isBlurred: id === options.blurredId, createdAt: id, updatedAt: id });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, { dbName: DB_NAME, count, options });
  await page.reload();
  await expect(page.locator('.card').first()).toBeVisible({ timeout: 30000 });
}

export const selectButton = '.library-mode-actions button:first-child';
