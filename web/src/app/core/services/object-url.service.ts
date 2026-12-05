import { Injectable } from '@angular/core';
import { isIOS } from '../../shared/utils/constants';

@Injectable({ providedIn: 'root' })
export class ObjectUrlService {
  private cache = new Map<string, string>();
  private owned = new Map<string, { src: Blob | string; url: string; owners: Set<string> }[]>();

  async createUrl(key: string, src: Blob | string): Promise<string> {
    if (this.cache.has(key)) {
      return this.cache.get(key)!;
    }

    let url: string;

    if (isIOS) {
      url = src as string;
    } else {
      url = URL.createObjectURL(src as Blob);
    }

    this.cache.set(key, url);
    return url;
  }

  revokeUrl(key: string) {
    const url = this.cache.get(key);
    if (url) {
      URL.revokeObjectURL(url);
      this.cache.delete(key);
    }
  }

  acquireUrl(key: string, src: Blob | string, owner: string): string {
    const entries = this.owned.get(key) ?? [];
    let current = entries.find(entry => entry.src === src);

    if (!current) {
      const url = isIOS ? src as string : URL.createObjectURL(src as Blob);
      current = { src, url, owners: new Set() };
      entries.push(current);
      this.owned.set(key, entries);
    }

    current.owners.add(owner);

    // an owner can keep an old URL alive only until it switches to the replacement
    for (const entry of entries) {
      if (entry === current || !entry.owners.delete(owner)) continue;
      if (!entry.owners.size) this.releaseOwnedEntry(key, entry);
    }

    return current.url;
  }

  releaseUrl(key: string, owner: string) {
    for (const entry of this.owned.get(key) ?? []) {
      if (!entry.owners.delete(owner) || entry.owners.size) continue;
      this.releaseOwnedEntry(key, entry);
    }
  }

  pruneUnownedByPrefix(prefix: string) {
    for (const [key, entries] of this.owned) {
      if (!key.startsWith(prefix)) continue;
      for (const entry of [...entries]) {
        if (!entry.owners.size) this.releaseOwnedEntry(key, entry);
      }
    }
  }

  revokeByPrefix(prefix: string) {
    for (const [key, url] of this.cache) {
      if (key.startsWith(prefix)) {
        URL.revokeObjectURL(url);
        this.cache.delete(key);
      }
    }
  }

  revokeAll() {
    this.cache.forEach(url => URL.revokeObjectURL(url));
    this.cache.clear();
    this.owned.forEach(entries => entries.forEach(entry => URL.revokeObjectURL(entry.url)));
    this.owned.clear();
  }

  private releaseOwnedEntry(
    key: string,
    entry: { src: Blob | string; url: string; owners: Set<string> }
  ) {
    if (entry.owners.size) return;
    URL.revokeObjectURL(entry.url);
    const entries = this.owned.get(key);
    if (!entries) return;

    const remaining = entries.filter(candidate => candidate !== entry);
    if (remaining.length) this.owned.set(key, remaining);
    else this.owned.delete(key);
  }
}
