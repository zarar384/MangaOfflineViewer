export function decodeQuotedPrintable(input: string): string {
  if (!input) return input;

  // delete "soft line breaks" =\r\n or =\n
  let s = input.replace(/=\r?\n/g, '');

  s = s.replace(/=([0-9A-F]{2})/gi, (_, hex) => {
    try {
      return String.fromCharCode(parseInt(hex, 16));
    } catch {
      return '';
    }
  });

  return s;
}

// sorts file names numerically when possible
export function numericNameSort(a: string, b: string) {
  // extract a number from a name
  const na = a.match(/(\d+)/);
  const nb = b.match(/(\d+)/);
  if (na && nb) return Number(na[0]) - Number(nb[0]);
  return a.localeCompare(b);
}

export function generateId(): string { return Math.random().toString(36).slice(2, 9); }
export function sleepIfNeeded() { return new Promise(r => setTimeout(r, 0)); }

export function calculateProgress(start: number, end: number, index: number, total: number): number {
  if (total === 0) return end;
  const step = (end - start) / total;
  return Math.min(end, Math.floor(start + step * index));
}

export function encodeQuotedPrintable(str: string): string {
  return str.replace(/[^\x20-\x7E\r\n]/g, chr => {
    if (chr === '\r' || chr === '\n') return chr;
    return '=' + chr.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
  }).replace(/ /g, (match, offset, original) => {
    if (offset === original.length - 1 || original[offset + 1] === '\r' || original[offset + 1] === '\n') return '=20';
    return ' ';
  }).replace(/\t/g, '=09').replace(/=$/gm, '=3D');
}

export async function blobToDataURL(blob: Blob, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
    reader.onabort = () => reject(signal?.reason ?? new DOMException('Image read cancelled', 'AbortError'));
    const abort = () => reader.abort();
    signal?.addEventListener('abort', abort, { once: true });
    reader.onloadend = () => signal?.removeEventListener('abort', abort);
    try {
      reader.readAsDataURL(blob);
    } catch (error) {
      signal?.removeEventListener('abort', abort);
      reject(error);
    }
  });
}

export function downloadBlob(blob: Blob, filename: string, onReleased?: () => void) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  // Safari needs the anchor in the document and time to consume a large download.
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      onReleased?.();
    }, 60_000);
  }
}
