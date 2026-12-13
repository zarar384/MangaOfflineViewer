import { CommonModule } from '@angular/common';
import { Component, inject, Input, OnChanges, SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { Chapter } from '../../../core/models/chapter.model';
import { PagesRepository } from '../../../core/repositories/pages.repository';
import { Subject } from 'rxjs';
import { MolvDropUploaderComponents } from '../molv-drop-uploader/molv-drop-uploader.components';
import { Tab } from '../../../core/models/tab.model';
import { TabsService } from '../../../core/services/tabs.service';
import { MolvModule } from '../molv-module.component';
import { ChaptersListService } from '../../../core/services/chapters-list.service';
import { BookmarksService } from 'src/app/core/services/bookmarks.service';
import { MolvLoaderComponent } from '../molv-loader/molv-loader.component';

@Component({
  selector: 'movl-chapter-item',
  templateUrl: './movl-chapter-item.component.html',
  styleUrls: ['./movl-chapter-item.component.css'],
  imports: [CommonModule, FormsModule, TranslocoPipe, MolvDropUploaderComponents, MolvModule, MolvLoaderComponent],
  standalone: true
})
export class ChapterItemComponent implements OnChanges {

  @Input({ required: true }) chapter!: Chapter;
  @Input() isRead = false;
  @Input() currentPageId?: number;
  @Input() isGlobalEditMode = false; // if true, all items are in edit mode

  private listService = inject(ChaptersListService);

  pageIds: number[] = [];
  pagesCount = 0;
  isOpen = false;
  pageLoadState: 'loading' | 'ready' | 'empty' | 'error' = 'empty';
  private pagesLoadToken = 0;

  // Uploader
  isEditMode = false;
  saveAll$ = new Subject<[Tab, Chapter | undefined]>();
  clearAll$ = new Subject<void>();

  editTitle: string = '';
  filesProcessing = false;
  private preparingSave = false;

  get isBusy(): boolean {
    return this.preparingSave || this.filesProcessing;
  }

  constructor(
    private pagesRepo: PagesRepository,
    private tabService: TabsService,
    private bookmarksService: BookmarksService
  ) { }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['chapter']?.currentValue) {
      // a reused component must ignore a request from the previous chapter
      if (changes['chapter'].previousValue?.id !== changes['chapter'].currentValue.id) {
        this.closePages();
      }
      this.loadCount();
    }
  }

  toggle() {
    if (this.isOpen) this.closePages();
    else {
      this.isOpen = true;
      void this.loadPages();
    }
  }

  upload(event: Event) {
    event.stopPropagation();

    this.isOpen = true;
    this.isEditMode = true;
    this.editTitle = this.chapter.title;
    this.pageIds = [];
    this.pageLoadState = 'empty';
    this.pagesLoadToken++;
  }

  async openChapter() {
    if (!this.chapter.id) return;

    this.tabService.open({
      mangaId: this.chapter.tabId!,
      pageId: null,
      chapterId: this.chapter.id!
    });
  }

  openPage(pageId: number) {
    this.tabService.open({
      mangaId: this.chapter.tabId!,
      pageId: pageId,
      chapterId: this.chapter.id!
    });
  }

  async loadPages() {
    const chapterId = this.chapter.id;
    const token = ++this.pagesLoadToken;

    this.pageIds = [];
    this.pageLoadState = 'loading';

    if (!chapterId) {
      this.pageIds = [];
      this.pageLoadState = 'empty';
      return;
    }

    try {
      // page numbers only need persisted ids; getOrderedIds stays key-only for current records
      const ids = await this.pagesRepo.getOrderedIds(this.chapter.tabId, this.chapter);

      // delayed reads may finish after collapse, reopen or chapter replacement
      if (!this.isOpen || token !== this.pagesLoadToken || chapterId !== this.chapter.id) return;

      this.pageIds = ids;
      this.pageLoadState = ids.length ? 'ready' : 'empty';
    } catch (error) {
      if (!this.isOpen || token !== this.pagesLoadToken || chapterId !== this.chapter.id) return;
      console.error('Failed to load chapter pages', error);
      this.pageIds = [];
      this.pageLoadState = 'error';
    }
  }

  private closePages() {
    this.pagesLoadToken++;
    this.isOpen = false;
    this.pageIds = []; // free up memory
    this.pageLoadState = 'empty';
  }

  private async loadCount() {
    if (!this.chapter.id) {
      this.pagesCount = 0;
      return;
    }

    this.pagesCount = await this.pagesRepo.countByChapter(this.chapter.id);
  }

  // EDIT MODE ACTIONS
  cancel() {
    this.clearAll$.next();
    this.isEditMode = false;
    this.closePages();
  }

  async saveAndClose() {
    if (this.isBusy) return;
    this.preparingSave = true;

    try {
      const chapter = { ...this.chapter, title: this.editTitle.trim() || `Chapter ${this.chapter.id}` };
      const tab = await this.tabService.getTabById(chapter.tabId);

      if (!tab) {
        console.error('Tab not found');
        return;
      }

      this.saveAll$.next([tab, chapter]);
    }
    catch (err) {
      console.error('Error saving tab', err);
    }
    finally {
      this.preparingSave = false;
    }
  }

  async onSaveFinished() {
    this.isEditMode = false;
    this.closePages();
    try {
      await this.listService.reload();
      const saved = this.listService.chapters().find(chapter => chapter.id === this.chapter.id);
      if (saved) this.chapter.title = saved.title;
      await this.loadCount();
    } catch (error) {
      console.error('Error refreshing saved chapter', error);
    }
  }

  async delete() {
    if (!this.chapter.id) return;
    
    try{
     await this.tabService.deleteChapter(this.chapter.id);
      this.clearAll$.next();

      // wait for delete to complete before closing edit mode
      await this.listService.reload();

      queueMicrotask(() => {
        this.isEditMode = false;
        this.closePages();
      });

    }
    catch (err) {
      console.error('Error deleting chapter', err);
    }
  }

  onOrderChange(event: Event) {
    const input = event.target as HTMLInputElement;
    const newOrder = parseInt(input.value, 10);

    if (isNaN(newOrder) || newOrder < 1)
      return;

    this.listService.moveChapter(this.chapter.id!, newOrder);
  }

  // Bookmarks
  get bookmarksCount(): number {
    if (!this.chapter.id) return 0;
    return this.bookmarksService.getBookmarksCount(this.chapter.id);
  }

  hasBookmark(pageId: number): boolean {
    if (!this.chapter.id) return false;
    return this.bookmarksService.hasBookmark(this.chapter.id, pageId);
  }
}
