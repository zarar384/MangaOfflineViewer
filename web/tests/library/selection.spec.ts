import { expect, test } from '../app';
import { addLibraryTab, createLibrary, readDeleteGraph, seedDeleteGraph, selectButton } from './library';

test('Toggle a blurred card once per click or key press without revealing it', async ({ page }) => {
  await createLibrary(page, 2, { blurredId: 2 });
  await page.locator(selectButton).click();
  const card = page.locator('.card-concealed');
  const checkbox = card.getByRole('checkbox');
  const count = page.locator('.selection-count strong');

  await card.click();
  await expect(checkbox).toBeChecked();
  await expect(count).toHaveText('1');

  // The checkbox is inside the card. Letting both handle the click
  // would toggle the same title twice and leave it selected.
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  await expect(count).toHaveText('0');
  await checkbox.press('Space');
  await expect(card).toHaveClass(/card-selected/);
  await expect(count).toHaveText('1');

  await page.locator('.selection-exit').click();
  await expect(card.locator('.card-reveal')).toBeVisible();
  await page.locator(selectButton).click();
  await expect(count).toHaveText('0');
  await expect(checkbox).not.toBeChecked();
});

test('Select page adds only the current page and keeps earlier selections', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createLibrary(page, 23);
  await page.locator(selectButton).click();
  const selectPage = page.getByRole('button', { name: 'Select page' });
  const count = page.locator('.selection-count strong');
  const checked = page.locator('.card-selection-checkbox:checked');

  await selectPage.click();
  await selectPage.click();
  await expect(count).toHaveText('10');
  await expect(checked).toHaveCount(10);

  // The last page has only three titles. Skip page 2 to check that
  // changing the page size does not select the ten titles in between.
  await page.getByRole('button', { name: '3', exact: true }).click();
  await expect(page.locator('.card')).toHaveCount(3);
  await expect(checked).toHaveCount(0);
  await selectPage.click();
  await expect(count).toHaveText('13');
  await page.locator('.pagination-select').selectOption({ label: '50' });
  await expect(page.locator('.card')).toHaveCount(23);
  await expect(checked).toHaveCount(13);
  await expect(page.locator('.card-selected .title')).toHaveText([
    'Book 23', 'Book 22', 'Book 21', 'Book 20', 'Book 19',
    'Book 18', 'Book 17', 'Book 16', 'Book 15', 'Book 14',
    'Book 3', 'Book 2', 'Book 1'
  ]);
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(count).toHaveText('0');
  await expect(checked).toHaveCount(0);
});

test('Select all includes titles hidden by search and the blur setting', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createLibrary(page, 24, { blurredId: 24, hideBlurred: true });
  await page.locator(selectButton).click();
  const search = page.locator('molv-search input');
  const count = page.locator('.selection-count strong');

  // Book 24 would normally appear first. Only Book 23 matches the search.
  await expect(page.locator('.title').first()).toHaveText('Book 23');
  await search.fill('Book 23');
  await expect(page.locator('.card .title')).toHaveText(['Book 23']);
  await page.getByRole('button', { name: 'Select page' }).click();
  await expect(count).toHaveText('1');
  await page.getByRole('button', { name: 'Select all' }).click();
  await expect(count).toHaveText('24');

  await page.locator('.card-selection-checkbox').click();
  await expect(count).toHaveText('23');
  await search.clear();
  await expect(page.locator('.card')).toHaveCount(10);
  await expect(page.locator('.card-selection-checkbox').first()).not.toBeChecked();
  await expect(page.locator('.card-selection-checkbox:checked')).toHaveCount(9);
  await expect(count).toHaveText('23');
});

test('Repeat a mobile action and select all even when search has no results', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createLibrary(page, 12);
  await page.locator(selectButton).click();
  const menu = page.locator('.selection-mobile-actions select');
  const count = page.locator('.selection-count strong');

  // Return to the placeholder so choosing the same action fires another change.
  await menu.selectOption({ label: 'Select page' });
  await expect(count).toHaveText('10');
  await expect(menu.locator('option:checked')).toHaveText('Selection actions');
  await page.locator('.card-selection-checkbox').first().click();
  await expect(count).toHaveText('9');
  await menu.selectOption({ label: 'Select page' });
  await expect(count).toHaveText('10');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('molv-search input').fill('Missing title');
  await expect(page.locator('p.library-state')).toBeVisible();
  await expect(count).toHaveText('10');
  await menu.selectOption({ label: 'Select all' });
  await expect(count).toHaveText('12');
  await menu.selectOption({ label: 'Clear selection' });
  await expect(count).toHaveText('0');
});

test('Drop a deleted title from the selection when the library refreshes', async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createLibrary(page, 24, { blurredId: 24, hideBlurred: true });
  await page.locator(selectButton).click();
  const selectAll = page.getByRole('button', { name: 'Select all' });
  const count = page.locator('.selection-count strong');
  await selectAll.click();
  await expect(count).toHaveText('24');

  // Both tabs share this test's IndexedDB. Delete Book 23 through the
  // ordinary card menu while the first tab still has all titles selected.
  const other = await context.newPage();
  await other.goto('/');
  const book = other.locator('.card').filter({ hasText: 'Book 23' });
  await book.locator('.molv-card-action').click();
  await book.locator('.card-menu-item.danger').click();
  await expect(other.locator('.title').first()).toHaveText('Book 22');
  await other.close();

  // Search reloads the library. Check the count before clicking Select all
  // again so that replacing the selection cannot hide a stale ID.
  await page.locator('molv-search input').fill('Book 22');
  await expect(page.locator('.card .title')).toHaveText(['Book 22']);
  await expect(count).toHaveText('23');
  await expect(page.locator('.card-selection-checkbox')).toBeChecked();
  await selectAll.click();
  await expect(count).toHaveText('23');
});

test('Confirm selected manga deletion and keep the search snapshot intact', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 });
  await createLibrary(page, 13, { blurredId: 13 });
  await seedDeleteGraph(page, Array.from({ length: 13 }, (_, index) => index + 1));
  await page.locator(selectButton).click();
  await page.locator('.selection-mobile-actions select').selectOption({ label: 'Select all' });

  const deleteButton = page.locator('.pagination-actions').getByRole('button', { name: 'Delete', exact: true });
  await deleteButton.click();
  const dialog = page.locator('.window');
  await expect(dialog).toContainText('Selected manga: 13');
  await expect(dialog).toContainText('1 hidden or blurred manga');
  await expect(dialog).toContainText('entire library');
  await expect(page.locator('.manga-home')).toHaveAttribute('inert', '');
  await expect.poll(() => dialog.evaluate(element =>
    element.contains(document.activeElement)
  )).toBe(true);
  const dialogBox = await dialog.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      closeTop: element.querySelector('.window-controls button')!.getBoundingClientRect().top
    };
  });
  expect(dialogBox.top).toBeGreaterThanOrEqual(0);
  expect(dialogBox.bottom).toBeLessThanOrEqual(320);
  expect(dialogBox.closeTop).toBeGreaterThanOrEqual(0);

  // Programmatic focus and a forced pointer event both verify that inert protects
  // background controls while keyboard focus remains inside the modal.
  const backgroundCheckbox = page.locator('.card-selection-checkbox').first();
  await backgroundCheckbox.evaluate(element => element.focus());
  await expect(backgroundCheckbox).not.toBeFocused();
  await backgroundCheckbox.click({ force: true });
  await expect(page.locator('.selection-count strong')).toHaveText('13');

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(deleteButton).toBeFocused();
  await expect(page.locator('.manga-home')).not.toHaveAttribute('inert', '');
  await expect(page.locator('.selection-count strong')).toHaveText('13');
  await expect(page.locator('.selection-mode')).toBeVisible();

  await page.locator('molv-search input').fill('Book 12');
  await expect(page.locator('.card .title')).toHaveText(['Book 12']);
  await deleteButton.click();
  await expect(dialog).toContainText('Selected manga: 13');

  // A title inserted after confirmation opens is outside the snapshotted ID set
  // and must survive even though the original selection covered the whole library.
  await addLibraryTab(page, 14);
  await page.evaluate(() => {
    const originals = {
      storeGet: IDBObjectStore.prototype.get,
      storeGetAll: IDBObjectStore.prototype.getAll,
      storeOpenCursor: IDBObjectStore.prototype.openCursor,
      indexGet: IDBIndex.prototype.get,
      indexGetAll: IDBIndex.prototype.getAll,
      indexOpenCursor: IDBIndex.prototype.openCursor
    };
    const countRead = (store: IDBObjectStore) => {
      if (store.name === 'pages' && store.transaction.mode === 'readwrite') {
        Reflect.set(window, 'pageValueReads', Number(Reflect.get(window, 'pageValueReads')) + 1);
      }
    };

    Reflect.set(window, 'pageValueReads', 0);
    Object.defineProperty(window, 'restorePageReads', {
      configurable: true,
      value: () => {
        IDBObjectStore.prototype.get = originals.storeGet;
        IDBObjectStore.prototype.getAll = originals.storeGetAll;
        IDBObjectStore.prototype.openCursor = originals.storeOpenCursor;
        IDBIndex.prototype.get = originals.indexGet;
        IDBIndex.prototype.getAll = originals.indexGetAll;
        IDBIndex.prototype.openCursor = originals.indexOpenCursor;
        Reflect.deleteProperty(window, 'restorePageReads');
      }
    });
    // Key cursors are intentionally not instrumented: primaryKeys() must remain
    // able to enumerate page IDs without materializing image payloads.
    IDBObjectStore.prototype.get = function (query) {
      countRead(this);
      return originals.storeGet.call(this, query);
    };
    IDBObjectStore.prototype.getAll = function (...args: Parameters<IDBObjectStore['getAll']>) {
      countRead(this);
      return originals.storeGetAll.apply(this, args);
    };
    IDBObjectStore.prototype.openCursor = function (...args: Parameters<IDBObjectStore['openCursor']>) {
      countRead(this);
      return originals.storeOpenCursor.apply(this, args);
    };
    IDBIndex.prototype.get = function (query) {
      countRead(this.objectStore);
      return originals.indexGet.call(this, query);
    };
    IDBIndex.prototype.getAll = function (...args: Parameters<IDBIndex['getAll']>) {
      countRead(this.objectStore);
      return originals.indexGetAll.apply(this, args);
    };
    IDBIndex.prototype.openCursor = function (...args: Parameters<IDBIndex['openCursor']>) {
      countRead(this.objectStore);
      return originals.indexOpenCursor.apply(this, args);
    };
  });
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page.locator('molv-search input')).toHaveValue('Book 12');
  await expect(page.locator('.selection-mode')).toHaveCount(0);
  await expect(page.locator('p.library-state')).toContainText('No manga found');
  expect(await page.evaluate(() => Number(Reflect.get(window, 'pageValueReads')))).toBe(0);
  await page.evaluate(() => {
    const restore = Reflect.get(window, 'restorePageReads') as (() => void) | undefined;
    restore?.();
  });
  await expect.poll(() => readDeleteGraph(
    page,
    Array.from({ length: 13 }, (_, index) => index + 1)
  )).toEqual({
    tabs: 0,
    pages: 0,
    bookmarks: 0,
    chapters: 0,
    userTabs: 0,
    readingProgress: 0
  });
  await expect.poll(() => readDeleteGraph(page, [14])).toEqual({
    tabs: 1,
    pages: 0,
    bookmarks: 0,
    chapters: 0,
    userTabs: 0,
    readingProgress: 0
  });
});

test('Roll back every store after a bulk delete failure and allow retry', async ({ page }) => {
  await createLibrary(page, 2);
  await seedDeleteGraph(page, [1, 2]);
  await page.locator(selectButton).click();
  await page.locator('.card').first().getByRole('checkbox').click();
  await page.locator('.pagination-actions').getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.locator('.window');

  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.delete;
    Object.defineProperty(window, 'restoreDeleteFailure', {
      configurable: true,
      value: () => {
        IDBObjectStore.prototype.delete = original;
        Reflect.deleteProperty(window, 'restoreDeleteFailure');
      }
    });
    IDBObjectStore.prototype.delete = function (query) {
      const request = original.call(this, query);
      // Abort at the final store so every earlier delete has executed inside
      // the transaction before IndexedDB proves the complete rollback.
      if (this.name === 'readingProgress') {
        const transaction = this.transaction;
        request.addEventListener('success', () => transaction.abort(), { once: true });
      }
      return request;
    };
  });

  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Failed to delete manga');
  await expect(page.locator('.selection-count strong')).toHaveText('1');
  await expect.poll(() => dialog.evaluate(element =>
    element.contains(document.activeElement)
  )).toBe(true);
  // A failed transaction must recover keyboard control without moving focus to
  // the destructive action. Escape cancels this attempt and keeps the selection.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.selection-count strong')).toHaveText('1');
  await page.locator('.pagination-actions').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => readDeleteGraph(page, [2])).toEqual({
    tabs: 1,
    pages: 1,
    bookmarks: 1,
    chapters: 1,
    userTabs: 1,
    readingProgress: 1
  });
  // The unselected manga graph is never part of the transaction.
  await expect.poll(() => readDeleteGraph(page, [1])).toEqual({
    tabs: 1,
    pages: 1,
    bookmarks: 1,
    chapters: 1,
    userTabs: 1,
    readingProgress: 1
  });

  await page.evaluate(() => {
    const restore = Reflect.get(window, 'restoreDeleteFailure') as (() => void) | undefined;
    restore?.();
  });
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.selection-mode')).toHaveCount(0);
  await expect.poll(() => readDeleteGraph(page, [2])).toEqual({
    tabs: 0,
    pages: 0,
    bookmarks: 0,
    chapters: 0,
    userTabs: 0,
    readingProgress: 0
  });
  await expect.poll(() => readDeleteGraph(page, [1])).toEqual({
    tabs: 1,
    pages: 1,
    bookmarks: 1,
    chapters: 1,
    userTabs: 1,
    readingProgress: 1
  });
});
