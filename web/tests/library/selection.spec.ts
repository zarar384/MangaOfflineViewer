import { expect, test } from '../app';
import { createLibrary, selectButton } from './library';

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
