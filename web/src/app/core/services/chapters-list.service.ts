import { Injectable, computed, signal } from '@angular/core';
import { Chapter } from '../models/chapter.model';
import { ReadingProgress } from '../models/reading-progress.model';
import { ReadingProgressRepository } from '../repositories/reading-progress.repository';
import { ChaptersRepository, reconcileChapterOrder } from '../repositories/chapters.repository';
import { LanguageService } from './language.service';
import { LoadingService } from './loading.service';

@Injectable()
export class ChaptersListService {

  /** Chapters as persisted in DB */
  readonly chapters = signal<Chapter[]>([]);

  /**
   * Locally reordered chapters — set while user edits, null when not editing.
   * Never written to DB until commitPendingOrder() is called.
   */
  readonly pendingOrder = signal<Chapter[] | null>(null);

  /** What the UI renders: pending draft if present, otherwise DB state */
  readonly displayChapters = computed(() => this.pendingOrder() ?? this.chapters());

  readonly readingProgress = signal<ReadingProgress | undefined>(undefined);
  readonly currentChapterIndex = computed(() => {
    const id = this.readingProgress()?.chapterId;
    return id == null ? -1 : this.displayChapters().findIndex(chapter => chapter.id === id);
  });

  private mangaId: number | null = null;
  private reloadToken = 0;
  
  // keep track of additions even if the user switches manga
  private readonly addingIds = signal<ReadonlySet<number>>(new Set());

  constructor(
    private chaptersRepo: ChaptersRepository,
    private progressRepo: ReadingProgressRepository,
    private langService: LanguageService,
    private loading: LoadingService
  ) { }

  setMangaId(id: number | null) {
    if (this.mangaId !== id) {
      this.pendingOrder.set(null);
      this.readingProgress.set(undefined);
      this.chapters.set([]);
    }
    this.mangaId = id;
    this.reload();
  }

  async reload() {
    const id = this.mangaId;
    const token = ++this.reloadToken;
    if (!id) {
      this.chapters.set([]);
      return;
    }
    const [list, progress] = await Promise.all([
      this.chaptersRepo.getAll(id),
      this.progressRepo.get(id)
    ]);
    // ignore stale results after another reload or manga change
    if (token !== this.reloadToken || id !== this.mangaId) return;
    this.chapters.set(list);
    this.readingProgress.set(progress);

    const pending = this.pendingOrder();
    if (pending) {
      // preserve the draft order using fresh chapters, then append new chapters
      const ordered = reconcileChapterOrder(list, pending);
      this.pendingOrder.set(ordered.map((chapter, index) => ({ ...chapter, order: index + 1 })));
    }
  }

  isAdding(id: number | null): boolean {
    return id !== null && this.addingIds().has(id);
  }

  async addChapter() {
    const id = this.mangaId;
    if (!id || this.isAdding(id)) return;

    // block repeated additions for this manga before starting the async work
    this.addingIds.update(ids => new Set(ids).add(id));
    try {
      await this.chaptersRepo.addNext(id, this.langService.translate('chapter'));
      // don't reload a different manga after navigation
      if (this.mangaId === id) await this.reload();
    } finally {
      this.addingIds.update(ids => {
        const remaining = new Set(ids);
        remaining.delete(id);
        return remaining;
      });
    }
  }

  /**
   * Move a chapter to a new position locally.
   * No DB write — call commitPendingOrder() to persist.
   */
  moveChapter(chapterId: number, newOrder: number): void {
    const current = (this.pendingOrder() ?? this.chapters()).map(c => ({ ...c }));
    const idx = current.findIndex(c => c.id === chapterId);
    if (idx === -1) return;

    const [moved] = current.splice(idx, 1);
    const insertAt = Math.min(Math.max(newOrder - 1, 0), current.length);
    current.splice(insertAt, 0, moved);

    // Keep order field in sync with visual position
    current.forEach((c, i) => { c.order = i + 1; });

    this.pendingOrder.set(current);
  }

  /**
   * Persist pending order to DB in one transaction.
   * Called from MangaPageComponent.save().
   */
  async commitPendingOrder(): Promise<void> {
    const pending = this.pendingOrder();
    const id = this.mangaId;
    if (!pending || !id) return;

    this.loading.show();
    try {
      await this.chaptersRepo.reorder(id, pending);
      if (this.mangaId === id) {
        // keep changes made while the order was being saved
        if (this.pendingOrder() === pending) this.pendingOrder.set(null);
        await this.reload();
      }
    } finally {
      this.loading.hide();
    }
  }

  /** Discard any unsaved order changes. Called from MangaPageComponent.cancel(). */
  discardPendingOrder(): void {
    this.pendingOrder.set(null);
  }
}

