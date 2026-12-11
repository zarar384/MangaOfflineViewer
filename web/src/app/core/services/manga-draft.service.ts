import { effect, Injectable, signal } from '@angular/core';
import { Tab } from '../models/tab.model';
import { Chapter } from '../models/chapter.model';
import { Page } from '../models/page.model';

export interface MangaDraft {
  tab: Tab;
  chapters: Chapter[];
  pages: Page[];
}

@Injectable({
  providedIn: 'root',
})

export class MangaDraftService {
  private STORAGE_KEY = 'manga_draft';

  private _draft = signal<MangaDraft | null>(null);

  private saveTimeout: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.loadFromStorage();

    // auto-save to localStorage on changes with debounce
    effect(() => {
      const value = this._draft();

      clearTimeout(this.saveTimeout);

      if (!value) {
        localStorage.removeItem(this.STORAGE_KEY);
        return;
      }

      this.saveTimeout = setTimeout(() => this.flush(), 300);
    });
  }

  // Immediately persist the current draft, bypassing the debounce.
  // Used when the tab/app is about to be backgrounded (visibilitychange),
  // where the debounced write might not run in time.
  flush() {
    clearTimeout(this.saveTimeout);

    const value = this._draft();

    if (!value) {
      localStorage.removeItem(this.STORAGE_KEY);
      return;
    }

    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(value));
  }

  // INIT
  private loadFromStorage() {
    try {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      if (!saved) return;

      const parsed = JSON.parse(saved) as MangaDraft;

      // validate data
      if (!parsed.tab) return;

      this._draft.set({
        tab: parsed.tab,
        chapters: parsed.chapters ?? [],
        pages: parsed.pages ?? []
      });

    } catch {
      console.warn('Invalid draft in storage');
      localStorage.removeItem(this.STORAGE_KEY);
    }
  }

  
  clear() {
    clearTimeout(this.saveTimeout);
    this._draft.set(null);
    localStorage.removeItem(this.STORAGE_KEY);
  }

  // TAB
  setDraft(tab: Tab) {
    this._draft.set({
      tab,
      chapters: [],
      pages: []
    });
  }

  updateTab(tab: Partial<Tab>) {
    const current = this._draft();
    if (!current) return;

    this._draft.set({
      ...current,
      tab: { ...current.tab, ...tab }
    });
  }

 // GETTERS
  getDraft() {
    return this._draft();
  }

  getTab() {
    return this._draft()?.tab ?? null;
  }

}
