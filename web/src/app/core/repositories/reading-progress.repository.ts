import { Injectable } from '@angular/core';
import { db } from '../database/manga-db';
import { ReadingProgress } from '../models/reading-progress.model';

@Injectable({ providedIn: 'root' })
export class ReadingProgressRepository {
  /** Returns the single persisted progress record for a manga. */
  get(tabId: number): Promise<ReadingProgress | undefined> {
    return this.read(tabId).catch(error => {
      // Reading must still work when progress is unavailable.
      console.warn('Failed to load reading progress', error);
      return undefined;
    });
  }

  /** Backup creation must fail on read errors instead of treating them as no progress. */
  getForBackup(tabId: number): Promise<ReadingProgress | undefined> {
    return this.read(tabId);
  }

  /** Inserts or replaces the progress record for a manga. */
  put(progress: ReadingProgress, onlyIfMissing = false): Promise<number | undefined> {
    return db.transaction('rw', db.pages, db.readingProgress, async () => {
      // A delayed write must not recreate progress after a page was deleted.
      if (!await db.pages.where('id').equals(progress.pageId).count()) return;
      if (onlyIfMissing && await db.readingProgress.get(progress.tabId)) return;
      return db.readingProgress.put(progress);
    });
  }

  /** Deletes the persisted progress record for a manga. */
  delete(tabId: number): Promise<void> {
    return db.readingProgress.delete(tabId);
  }

  private read(tabId: number): Promise<ReadingProgress | undefined> {
    return db.readingProgress.get(tabId);
  }
}
