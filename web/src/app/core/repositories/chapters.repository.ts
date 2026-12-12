import { Injectable } from '@angular/core';
import { Dexie } from 'dexie';
import { db } from '../database/manga-db';
import { Chapter } from '../models/chapter.model';

export const CHAPTERS_SEED: Chapter[] = [
  {
    id: 1,
    tabId: 1,
    title: "Chapter 1 - Romance Dawn",
    order: 1,
    createdAt: Date.now(),
    updatedAt: Date.now()
  },
  {
    id: 2,
    tabId: 1,
    title: "Chapter 2 - They Call Him Straw Hat Luffy",
    order: 2,
    createdAt: Date.now(),
    updatedAt: Date.now()
  },
  {
    id: 3,
    tabId: 1,
    title: "Chapter 3 - Enter Zoro",
    order: 3,
    createdAt: Date.now(),
    updatedAt: Date.now()
  },
  {
    id: 4,
    tabId: 2,
    title: "Chapter 1 - Uzumaki Naruto",
    order: 1,
    createdAt: Date.now(),
    updatedAt: Date.now()
  },
  {
    id: 5,
    tabId: 2,
    title: "Chapter 2 - Konohamaru",
    order: 2,
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
];

export function reconcileChapterOrder(
  current: readonly Chapter[],
  requested: readonly Chapter[]
): Chapter[] {
  const byId = new Map(
    current
      .filter((chapter): chapter is Chapter & { id: number } => chapter.id != null)
      .map(chapter => [chapter.id, chapter])
  );
  const ordered: Chapter[] = [];
  const addedIds = new Set<number>();

  for (const chapter of requested) {
    if (chapter.id == null || addedIds.has(chapter.id)) continue;
    const fresh = byId.get(chapter.id);
    if (!fresh) continue;

    ordered.push({ ...fresh });
    addedIds.add(chapter.id);
  }

  for (const chapter of current) {
    if (chapter.id == null || addedIds.has(chapter.id)) continue;
    ordered.push({ ...chapter });
    addedIds.add(chapter.id);
  }

  return ordered;
}

@Injectable({ providedIn: 'root' })
export class ChaptersRepository {

  constructor() { }

  async delete(id: number): Promise<void> {
    await db.transaction('rw', db.pages, db.bookmarks, db.chapters, db.readingProgress, async () => {
      const chapter = await db.chapters.get(id);
      await db.pages.where('chapterId').equals(id).delete();
      await db.bookmarks.where('chapterId').equals(id).delete();
      await db.chapters.delete(id);
      if (chapter) {
        const progress = await db.readingProgress.get(chapter.tabId);
        if (progress?.chapterId === id) await db.readingProgress.delete(chapter.tabId);
      }
    });
  }

  async get(id: number): Promise<Chapter | undefined> {
    return db.chapters.get(id);
  }

  async getAll(tabId: number): Promise<Chapter[]> {
    return db.chapters
      .where('tabId')
      .equals(tabId)
      .sortBy('order');
  }

  async addNext(tabId: number, chapterLabel: string): Promise<number> {
    // calculate the order and insert in one transaction to avoid duplicate orders
    return db.transaction('rw', db.tabs, db.chapters, async () => {
      // don't add a chapter to a manga that has been deleted
      if (!await db.tabs.get(tabId)) throw new Error(`Tab with id ${tabId} not found`);

      const last = await db.chapters
        .where('[tabId+order]')
        .between([tabId, Dexie.minKey], [tabId, Dexie.maxKey], true, true)
        .last();
      const order = (last?.order ?? 0) + 1;
      const now = Date.now();
      
      return db.chapters.add({
        tabId,
        title: `${chapterLabel} ${order}`,
        order,
        createdAt: now,
        updatedAt: now
      });
    });
  }

  async getNextChapter(currentChapterId: number): Promise<Chapter | undefined> {
    const currentChapter = await this.get(currentChapterId);
    if (!currentChapter) return undefined;

    return db.chapters
      .where('[tabId+order]')
      .between(
        [currentChapter.tabId, currentChapter.order],
        [currentChapter.tabId, Dexie.maxKey],
        false,
        true
      )
      .first();
  }

  async getPrevChapter(currentChapterId: number): Promise<Chapter | undefined> {
    const currentChapter = await this.get(currentChapterId);
    if (!currentChapter) return undefined;

    return db.chapters
      .where('[tabId+order]')
      .between(
        [currentChapter.tabId, Dexie.minKey],
        [currentChapter.tabId, currentChapter.order],
        true,
        false
      )
      .last();
  }


  async reorder(tabId: number, reordered: Chapter[]): Promise<void> {

    await db.transaction('rw', db.chapters, db.pages, async () => {
      // keep only existing chapters in the requested order, then append new ones
      const existing = await db.chapters.where('tabId').equals(tabId).sortBy('order');
      const ordered = reconcileChapterOrder(existing, reordered);

      for (const [index, chapter] of ordered.entries()) {
        const newOrder = index + 1;
        // update order without restoring deleted chapters or overwriting other fields
        await db.chapters.update(chapter.id!, { order: newOrder, updatedAt: Date.now() });
        await db.pages
          .where('[tabId+chapterId]')
          .equals([tabId, chapter.id!])
          .modify({ chapterOrder: newOrder });
      }
    });
  }
}