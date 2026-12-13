import { Injectable } from '@angular/core';
import { Page } from '../models/page.model';
import { db } from '../database/manga-db';
import { Dexie } from 'dexie';
import { PageMeta } from 'src/app/shared/models/page-meta.model';
import { Chapter } from '../models/chapter.model';

export const PAGES_SEED: Page[] = [
  {
    id: 1,
    tabId: 1,
    chapterId: 1,
    order: 1,
    src: 'assets/favicon.ico?v=2'
  },
  {
    id: 2,
    tabId: 1,
    chapterId: 1,
    order: 2,
    src: 'assets/favicon.ico?v=2'
  },
  {
    id: 3,
    tabId: 1,
    chapterId: 1,
    order: 3,
    src: 'assets/favicon.ico?v=2'
  },
  {
    id: 4,
    tabId: 1,
    chapterId: 2,
    order: 1,
    src: 'assets/favicon.ico?v=2'
  },
  {
    id: 5,
    tabId: 1,
    chapterId: 2,
    order: 2,
    src: 'assets/favicon.ico?v=2'
  },
  {
    id: 6,
    tabId: 1,
    chapterId: 3,
    order: 1,
    src: 'assets/favicon.ico?v=2'
  },
];

@Injectable({ providedIn: 'root' })
export class PagesRepository {
  constructor() { }

  async get(id: number) {
    return db.pages.get(id);
  }

  async stageImportPage(src: Blob | string): Promise<number> {
    return db.importDrafts.add({ src, createdAt: Date.now() });
  }

  async discardImportPages(ids: number[]): Promise<void> {
    if (ids.length) await db.importDrafts.bulkDelete(ids);
  }

  async discardExpiredImportPages(): Promise<void> {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    await db.importDrafts.where('createdAt').below(cutoff).delete();
  }

  private pagesIn(tabId: number, chapterId?: number) {
    return chapterId == null
      ? db.pages.where('tabId').equals(tabId)
      : db.pages.where('[tabId+chapterId]').equals([tabId, chapterId]);
  }

  private orderedPages(tabId: number, chapterOrder?: number) {
    return db.pages
      .where('[tabId+chapterOrder+order]')
      .between(
        [tabId, chapterOrder ?? Dexie.minKey, Dexie.minKey],
        [tabId, chapterOrder ?? Dexie.maxKey, Dexie.maxKey]
      );
  }

  /** Read ordered keys only for the current chapter. Other chapters need counts only. */
  async getCardPosition(tabId: number, pageId: number, chapters: readonly Chapter[], index: number) {
    const chapter = chapters[index];
    // Independent read-only queries can run in parallel on WebKit.
    const [ids, counts] = await Promise.all([
      this.orderedPages(tabId, chapter?.order).primaryKeys(),
      Promise.all(chapter
        ? chapters.map(c => this.countByChapter(c.id!))
        : [this.pagesIn(tabId).count()])
    ]);
    const pages = counts[index];
    if (!pages) return null;

    const rank = ids.length === pages ? ids.indexOf(pageId) + 1 : 0;
    const page = rank || await this.legacyPageNumber(tabId, pageId, pages, chapter);
    if (!page) return null;

    const before = counts.slice(0, index).reduce((sum, count) => sum + count, 0);
    const total = counts.reduce((sum, count) => sum + count, 0);
    return { page, pages, position: before + page, total };
  }

  private async legacyPageNumber(tabId: number, pageId: number, pages: number, chapter?: Chapter) {
    // Old imports share the -1 order across chapters. Restrict those keys to this chapter.
    if (chapter?.id != null) {
      const members = new Set(await this.pagesIn(tabId, chapter.id).primaryKeys());
      if (!members.has(pageId)) return null;
      const legacy = (await this.orderedPages(tabId, -1).primaryKeys()).filter(id => members.has(id));
      if (legacy.length === pages) return legacy.indexOf(pageId) + 1;
    }

    // A missing compound key must not force a scan of all page values.
    const saved = await this.get(pageId);
    if (saved?.tabId !== tabId || (saved.chapterId ?? null) !== (chapter?.id ?? null)) return null;
    const page = saved.order;
    return page != null && page >= 1 && page <= pages ? page : null;
  }

  async getOrderedIds(tabId: number, chapter?: Pick<Chapter, 'id' | 'order'>): Promise<number[]> {
    if (chapter && chapter.id == null) throw new Error('Cannot export a chapter without an id.');
    // Chapter membership is authoritative. Older plain imports can have chapterOrder = -1,
    // and null/missing ordering fields omit rows from the compound index altogether.
    const scope = this.pagesIn(tabId, chapter?.id);
    const memberIds = await scope.primaryKeys();
    if (!memberIds.length) return [];

    const orderedIds = await this.orderedPages(tabId, chapter?.order).primaryKeys();
    const members = new Set(memberIds);
    if (orderedIds.length === members.size && orderedIds.every(id => members.has(id))) {
      return orderedIds; // Normal path stays key-only, without deserializing image payloads.
    }

    // Read legacy rows one at a time and retain only ordering fields, never a payload array.
    const ordering: { id: number; order: number; chapterOrder: number }[] = [];
    await scope.each(page => {
      ordering.push({ id: page.id!, order: page.order ?? 0, chapterOrder: page.chapterOrder ?? -1 });
    });
    ordering.sort((a, b) => (chapter ? 0 : a.chapterOrder - b.chapterOrder) || a.order - b.order);
    return ordering.map(page => page.id);
  }

  // get only page ids to avoid loading src blobs into memory
  async getMeta(tabId: number, chapterId?: number): Promise<PageMeta[]> {
    const result: PageMeta[] = [];

    try {
      if (!tabId) return result;

      if (chapterId !== undefined) {
        const pages = await this.getByChapter(tabId, chapterId);

        return pages.map(p => ({
          ...p,
          src: null
        }));
      }

      await this.orderedPages(tabId).each(p => {
        const meta = { ...p, src: null };
        result.push(meta);
      });

      return result;
    }
    catch (e) {
      console.error('Dexie getMeta error', e);
      return [];
    }
  }

  async getMetaByChapter(chapterId: number): Promise<PageMeta[]> {
    const pages = await db.pages
      .where('chapterId')
      .equals(chapterId)
      .sortBy('order');

    return pages.map(p => ({
      ...p,
      src: null
    }));
  }

  async getByChapter(tabId: number, chapterId: number) {
    return this.pagesIn(tabId, chapterId).sortBy('order');
  }

  async countByChapter(chapterId: number) {
    return db.pages
      .where('chapterId')
      .equals(chapterId)
      .count();
  }

}
