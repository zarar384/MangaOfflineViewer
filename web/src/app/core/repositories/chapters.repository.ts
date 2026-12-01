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

@Injectable({ providedIn: 'root' })
export class ChaptersRepository {

  constructor() { }

  async add(chapter: Chapter): Promise<number> {
    chapter.createdAt = chapter.createdAt ?? Date.now();
    chapter.updatedAt = Date.now();
    const id = await db.chapters.put(chapter);
    return id as number;
  }

  async update(chapter: Chapter): Promise<number> {
    chapter.updatedAt = Date.now();
    chapter.createdAt = chapter.createdAt ?? Date.now();
    const id = await db.chapters.put(chapter);

    await this.reorder(chapter.tabId, await this.getAll(chapter.tabId));
    return id as number;
  }

  async delete(id: number): Promise<void> {
    await db.transaction('rw', db.pages, db.bookmarks, db.chapters, async () => {
      await db.pages.where('chapterId').equals(id).delete();
      await db.bookmarks.where('chapterId').equals(id).delete();
      await db.chapters.delete(id);
    });
  }

  async deleteByTab(tabId: number): Promise<void> {
    await db.pages.where('tabId').equals(tabId).delete();
    await db.bookmarks.where('tabId').equals(tabId).delete();
    await db.chapters.where('tabId').equals(tabId).delete();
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

  async count(tabId: number): Promise<number> {
    return db.chapters
      .where('tabId')
      .equals(tabId)
      .count();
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


  async hasNextChapter(currentChapterId: number): Promise<boolean> {
    const nextChapter = await this.getNextChapter(currentChapterId);
    return !!nextChapter; // to boolean
  }

  async hasPrevChapter(currentChapterId: number): Promise<boolean> {
    const prevChapter = await this.getPrevChapter(currentChapterId);
    return !!prevChapter; // to boolean
  }

  async reorder(tabId: number, reordered: Chapter[]): Promise<void> {

    await db.transaction('rw', db.chapters, db.pages, async () => {
      // keep only existing chapters in the requested order, then append new ones
      const existing = await db.chapters.where('tabId').equals(tabId).sortBy('order');
      const byId = new Map(existing.map(chapter => [chapter.id, chapter]));
      const ordered: Chapter[] = [];
      for (const chapter of reordered) {
        const fresh = byId.get(chapter.id);
        if (fresh) {
          ordered.push(fresh);
          byId.delete(chapter.id);
        }
      }
      for (const chapter of existing) {
        if (byId.has(chapter.id)) ordered.push(chapter);
      }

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