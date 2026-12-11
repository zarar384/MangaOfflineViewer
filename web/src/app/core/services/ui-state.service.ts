import { Injectable, signal } from '@angular/core';
import { ViewMod } from '../../shared/enums/viewmod.enum';

@Injectable({ providedIn: 'root' })
export class UiStateService {
  private storageKey = 'ui-state';

  // signals
  private updateAvailableSignal = signal(false);
  updateAvailable = this.updateAvailableSignal.asReadonly();

  // View mode
  private currentViewSignal = signal<ViewMod>(ViewMod.Home);

  currentView = this.currentViewSignal.asReadonly();

  // Upload window
  private uploadWindowSignal = signal(false);

  // Sidebar visibility
  private sidebarVisibleSignal = signal(true);
  sidebarVisible = this.sidebarVisibleSignal.asReadonly();

  // Settings window
  private settingsWindowSignal = signal(false);

  // Reader settings window
  private readerSettingsWindowSignal = signal(false);

  // Selected manga
  private selectedMangaIdSignal = signal<number | null>(null);

  selectedMangaId = this.selectedMangaIdSignal.asReadonly();

  // Content visibility
  private showBlurredContentSignal = signal(false);
  private hideBlurredContentSignal = signal(false);

  showBlurredContent = this.showBlurredContentSignal.asReadonly();
  hideBlurredContent = this.hideBlurredContentSignal.asReadonly();

  constructor() {
    const saved = this.getState();

    // restore content visibility
    this.showBlurredContentSignal.set(saved.showBlurredContent === true);
    this.hideBlurredContentSignal.set(saved.hideBlurredContent === true);

    if (saved.viewMode) {
      this.currentViewSignal.set(saved.viewMode);
    }

    if (saved.selectedMangaId) {
      this.selectedMangaIdSignal.set(saved.selectedMangaId);
    }

    this.sidebarVisibleSignal.set(saved.sidebarVisible ?? false);
  }

  getState(): any {
    const state = localStorage.getItem(this.storageKey);
    return state ? JSON.parse(state) : {};
  }

  saveState(partialState: Partial<any>) {
    const currentState = this.getState();
    const newState = { ...currentState, ...partialState };
    localStorage.setItem(this.storageKey, JSON.stringify(newState));
  }

  getValue<T>(key: string): T | null {
    const state = this.getState();
    return state[key] ?? null;
  }

  // VIEW MODE
  async navigate(to: ViewMod) {
    const from = this.currentViewSignal();

    if (from === to) return;

    this.currentViewSignal.set(to);
    this.saveState({ viewMode: to });
  }

  // UPLOAD WINDOW
  setUploadWindow(value: boolean) {
    this.uploadWindowSignal.set(value);
  }

  uploadWindow() {
    return this.uploadWindowSignal();
  }

  // SIDEBAR VISIBILITY
  setSidebarVisible(value: boolean): void {
    this.sidebarVisibleSignal.set(value);
    this.saveState({ sidebarVisible: value });
  }

  toggleSidebar() {
    const value = !this.sidebarVisibleSignal();

    this.sidebarVisibleSignal.set(value);
    this.saveState({ sidebarVisible: value });
  }

  // SETTINGS WINDOW
  setSettingsWindow(value: boolean) {
    this.settingsWindowSignal.set(value);
  }

  settingsWindow() {
    return this.settingsWindowSignal();
  }

  // READER SETTINGS WINDOW
  setReaderSettingsWindow(value: boolean) {
    this.readerSettingsWindowSignal.set(value);
  }

  readerSettingsWindow() {
    return this.readerSettingsWindowSignal();
  }

  // SELECTED MANGA
  setSelectedManga(id: number | null) {
    this.selectedMangaIdSignal.set(id);
    this.saveState({ selectedMangaId: id });
  }

  // SW UPDATE AVAILABLE
  setUpdateAvailable(value: boolean) {
    this.updateAvailableSignal.set(value);
  }

  clearUpdate() {
    this.updateAvailableSignal.set(false);
  }

  // CONTENT VISIBILITY
  setShowBlurredContent(value: boolean) {
    this.showBlurredContentSignal.set(value);

    this.saveState({ showBlurredContent: value });
  }

  setHideBlurredContent(value: boolean) {
    this.hideBlurredContentSignal.set(value);
    
    this.saveState({ hideBlurredContent: value });
  }
}