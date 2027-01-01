import { expect, type Page } from '../app';
import { DB_NAME } from '../../src/app/core/db.config';

type DatabaseOperation =
  | { type: 'library'; count: number; options: { blurredId?: number; hideBlurred?: boolean } }
  | { type: 'seed-delete-graph'; ids: readonly number[] }
  | { type: 'read-delete-graph'; ids: readonly number[] }
  | { type: 'add-tab'; id: number };

async function useTestDatabase(page: Page, operation: DatabaseOperation) {
  return page.evaluate(async ({ dbName, operation }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    if (operation.type === 'library') {
      if (operation.options.hideBlurred) {
        const state = JSON.parse(localStorage.getItem('ui-state') ?? '{}');
        localStorage.setItem('ui-state', JSON.stringify({ ...state, hideBlurredContent: true }));
      }
      const tx = db.transaction('tabs', 'readwrite');
      const tabs = tx.objectStore('tabs');
      for (let id = 1; id <= operation.count; id++) {
        tabs.add({
          id,
          name: 'Book ' + id,
          mode: 'single',
          isBlurred: id === operation.options.blurredId,
          createdAt: id,
          updatedAt: id
        });
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } else if (operation.type === 'seed-delete-graph') {
      const stores = ['pages', 'bookmarks', 'chapters', 'userTabs', 'readingProgress'];
      const tx = db.transaction(stores, 'readwrite');
      // One linked record per store lets deletion and rollback tests verify the
      // complete manga graph without loading any real image payloads.
      for (const tabId of operation.ids) {
        const chapterId = tabId * 100;
        const pageId = tabId * 1000;
        tx.objectStore('pages').add({
          id: pageId, tabId, chapterId, chapterOrder: 1, order: 1,
          name: `${tabId}.jpg`, src: `image-data-${tabId}`
        });
        tx.objectStore('bookmarks').add({
          tabId, pageId, chapterId, createdAt: 1, title: `Bookmark ${tabId}`
        });
        tx.objectStore('chapters').add({
          id: chapterId, tabId, title: `Chapter ${tabId}`, order: 1,
          createdAt: 1, updatedAt: 1
        });
        tx.objectStore('userTabs').add({
          name: `Book ${tabId}`, tabId, createdAt: 1
        });
        tx.objectStore('readingProgress').add({
          tabId, chapterId, pageId, progress: 0.5, lastReadAt: 1
        });
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } else if (operation.type === 'add-tab') {
      const tx = db.transaction('tabs', 'readwrite');
      tx.objectStore('tabs').add({
        id: operation.id,
        name: `Book ${operation.id}`,
        mode: 'single',
        createdAt: operation.id,
        updatedAt: operation.id
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    }

    let result: Record<string, number> | undefined;
    if (operation.type === 'read-delete-graph') {
      const counts: Record<string, number> = {};
      // Counting by manga ID in every store catches a partially committed
      // cascade while avoiding any page payload reads.
      for (const storeName of ['tabs', 'pages', 'bookmarks', 'chapters', 'userTabs', 'readingProgress']) {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        for (const id of operation.ids) {
          const request = storeName === 'tabs' || storeName === 'readingProgress'
            ? store.count(id)
            : store.index('tabId').count(id);
          counts[storeName] = (counts[storeName] ?? 0) + await new Promise<number>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        }
      }
      result = counts;
    }

    db.close();
    return result;
  }, { dbName: DB_NAME, operation });
}

// Only the titles affect pagination. Skip images and chapters so even a
// 100-page library stays small and the app still calculates the page count.
export async function createLibrary(
  page: Page,
  count: number,
  options: { blurredId?: number; hideBlurred?: boolean } = {}
) {
  await useTestDatabase(page, { type: 'library', count, options });
  await page.reload();
  await expect(page.locator('.card').first()).toBeVisible({ timeout: 30000 });
}

export async function seedDeleteGraph(page: Page, ids: readonly number[]): Promise<void> {
  await useTestDatabase(page, { type: 'seed-delete-graph', ids });
}

export async function readDeleteGraph(
  page: Page,
  ids: readonly number[]
): Promise<Record<string, number>> {
  return await useTestDatabase(page, { type: 'read-delete-graph', ids }) as Record<string, number>;
}

export async function addLibraryTab(page: Page, id: number): Promise<void> {
  await useTestDatabase(page, { type: 'add-tab', id });
}

export const selectButton = '.library-mode-actions button:first-child';
