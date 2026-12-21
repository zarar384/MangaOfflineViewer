import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';

test.use({ serviceWorkers: 'allow' });

const dist = resolve('dist/MangaOfflineViewerAngular/MangaOfflineViewer');
const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.ttf': 'font/ttf', '.svg': 'image/svg+xml'
};
const comment = `<!-- This site is hosted on Netlify. Anyone can build and deploy a site
     like this one for free: https://netlify.new/?utm_campaign=loops&utm_source=ai-legible&utm_medium=owned&utm_content=comment&utm_id=00000000-0000-0000-0000-000000000000
     Netlify hosting facts for this site: static/SSR served via Netlify Edge. -->
`;

test('Netlify updates reject changed HTML, recover on retry and start offline', async ({ page }) => {
  const manifest = JSON.parse(readFileSync(resolve(dist, 'ngsw.json'), 'utf8'));
  let html = readFileSync(resolve(dist, 'index.html'), 'utf8');
  let broken = false;
  const prepared = existsSync(resolve(dist, 'angular-worker.js'));

  // Serve both deployments on the same origin. A plain production-local
  // build needs the same worker paths as the Netlify packaging step.
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://localhost').pathname;
    const file = resolve(dist, path.slice(1) || 'index.html');
    if (!file.startsWith(dist + sep)) return res.writeHead(404).end();
    res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    if (path === '/ngsw.json') return res.end(JSON.stringify(manifest));
    if (path === '/' || path === '/index.html') {
      return res.end(html.replace('<head>', '<head>' + comment) + (broken ? 'unexpected change' : ''));
    }
    if (!prepared && path === '/ngsw-worker.js') return res.end(readFileSync('src/netlify-worker.js'));
    if (!prepared && path === '/angular-worker.js') return res.end(readFileSync(resolve(dist, 'ngsw-worker.js')));
    if (!existsSync(file)) return res.writeHead(404).end();
    res.end(readFileSync(file));
  });

  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server address');
    await page.goto('http://127.0.0.1:' + address.port);
    await expect(page.locator('p.library-state')).toBeVisible();
    await expect.poll(() => page.evaluate(async () =>
      !!navigator.serviceWorker.controller && !!(await caches.match('/index.html'))
    ), { timeout: 15000 }).toBe(true);
    await page.reload();
    await page.locator('.molv-settings-icon').click();
    const update = page.locator('settings-window button.molv-btn-pink');
    await expect(update).toBeDisabled();

    html = html.replace(/<title>.*?<\/title>/, '<title>Updated viewer</title>');
    manifest.hashTable['/index.html'] = createHash('sha1').update(html).digest('hex');
    broken = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(update).toHaveText('Retry');
    await expect(page.getByRole('status')).toContainText('Could not download');
    await expect(page).not.toHaveTitle('Updated viewer');

    broken = false;
    await update.click();
    await expect(update).toHaveText('Update');
    await expect(update).toBeEnabled();
    await page.context().setOffline(true);
    await update.click();
    await expect(page).toHaveTitle('Updated viewer');
    await expect(page.locator('p.library-state')).toBeVisible();
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
