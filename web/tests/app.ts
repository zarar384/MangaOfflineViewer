import { expect, test as base } from '@playwright/test';
import { resolve, sep } from 'node:path';
export type { Page } from '@playwright/test';

export { expect };

// Use a clean profile for every test. Serve the prebuilt app from dist
// to avoid running a server or depending on external fonts.
export const test = base.extend({
  page: async ({ page, context, baseURL }, use) => {
    const dist = resolve('dist/MangaOfflineViewerAngular/MangaOfflineViewer');
    const errors: string[] = [];
    // Serve the same build and catch errors in every tab opened by the test.
    context.on('weberror', event => errors.push(event.error().message));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      // Complete the font import with an empty stylesheet. A 204 response can
      // leave the production stylesheet in print mode in WebKit.
      if (url.origin !== baseURL && route.request().resourceType() === 'stylesheet') {
        return route.fulfill({ contentType: 'text/css', body: '' });
      }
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
