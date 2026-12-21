import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const config = JSON.parse(readFileSync('angular.json', 'utf8'));
const dist = config.projects.MangaOfflineViewerAngular.architect.build.options.outputPath;
const manifest = JSON.parse(readFileSync(join(dist, 'ngsw.json'), 'utf8'));
if (manifest.index !== '/index.html' || !manifest.hashTable[manifest.index] || manifest.hashTable['/ngsw-worker.js']) {
  throw new Error('Expected the production-local manifest with a hashed index and an unhashed worker.');
}

// Use the same worker URL so browsers with an older app also pick up the fix.
copyFileSync('node_modules/@angular/service-worker/ngsw-worker.js', join(dist, 'angular-worker.js'));
copyFileSync('src/netlify-worker.js', join(dist, 'ngsw-worker.js'));
