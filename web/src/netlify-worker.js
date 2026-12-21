// Netlify only. Keep the existing ngsw-worker.js registration and Angular's
// manifest validation, including its cache-busting retry on a real mismatch.
importScripts('./angular-worker.js');

const networkFetch = self.fetch.bind(self);
const indexUrl = new URL('index.html', self.registration.scope);
const hostingComment = /<!-- This site is hosted on Netlify\.[^<>]*?utm_source=ai-legible[^<>]*?Netlify hosting facts for this site: static\/SSR served via Netlify Edge\. -->\r?\n/;

self.fetch = async (input, init) => {
  const response = await networkFetch(input, init);
  if (!(input instanceof Request) || input.method !== 'GET' || response.status !== 200 || response.redirected) {
    return response;
  }

  const url = new URL(input.url);
  if (url.origin !== indexUrl.origin || url.pathname !== indexUrl.pathname ||
      !response.headers.get('content-type')?.startsWith('text/html')) {
    return response;
  }

  // The CDN sometimes inserts this comment after the build. Only remove that
  // marker. Angular still checks the resulting bytes against the original hash.
  const html = await response.clone().text();
  const original = html.replace(hostingComment, '');
  if (original === html) return response;

  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(original, { headers });
};
