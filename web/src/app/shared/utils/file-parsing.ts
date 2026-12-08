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
