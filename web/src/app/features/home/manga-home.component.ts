import { Component, ElementRef, EventEmitter, Output, ViewChild, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MolvPaginationComponent } from '../../shared/components/molv-pagination/molv-pagination.component';
import { TabsService } from '../../core/services/tabs.service';
import { UiStateService } from '../../core/services/ui-state.service';
import { Tab } from '../../core/models/tab.model';
import { TabsComponent } from './tabs/tabs.component';
import { EditTabWindowComponent } from '../windows/edit-tab-window/edit-tab-window.component';
import { MolvSearchComponent } from 'src/app/shared/components/molv-search/molv-search/molv-search.component';
import { SearchToken } from 'src/app/shared/models/search-token.model';
import { TranslocoPipe } from '@jsverse/transloco';
import { MolvLoaderComponent } from '../../shared/components/molv-loader/molv-loader.component';
import { MolvModule } from '../../shared/components/molv-module.component';
import { WindowComponent } from '../../shared/components/window/window.component';
import { LoadingService } from '../../core/services/loading.service';

@Component({
  selector: 'app-manga-home',
  templateUrl: './manga-home.component.html',
  styleUrls: ['./manga-home.component.css'],
  standalone: true,
  imports: [
    TabsComponent,
    CommonModule,
    MolvPaginationComponent,
    EditTabWindowComponent,
    MolvSearchComponent,
    TranslocoPipe,
    MolvLoaderComponent,
    MolvModule,
    WindowComponent
  ]
})
export class MangaHomeComponent {

  @Output() mangaSelected = new EventEmitter<number | null>();
  @ViewChild('deleteButton') deleteButton?: ElementRef<HTMLButtonElement>;

  readonly page;
  readonly perPage;

  showEditWindow = false;
  tab: Tab | null = null;
  readonly selectionMode = signal(false);
  readonly selectedIds = signal<ReadonlySet<number>>(new Set());
  readonly deleteDialogIds = signal<ReadonlySet<number> | null>(null);
  readonly showDeleteWindow = computed(() => this.deleteDialogIds() !== null);
  readonly isDeleting = signal(false);
  readonly deleteError = signal<string | null>(null);
  readonly deleteBlurredCount = computed(() => {
    const blurredIds = this.tabsService.blurredTabIdsState();
    let count = 0;
    for (const id of this.deleteDialogIds() ?? []) {
      if (blurredIds.has(id)) count++;
    }
    return count;
  });
  readonly deletesEntireLibrary = computed(() => {
    const allIds = this.tabsService.allTabIdsState();
    const selected = this.deleteDialogIds();
    return selected !== null &&
      selected.size > 0 &&
      selected.size === allIds.size &&
      [...selected].every(id => allIds.has(id));
  });

  constructor(
    private uiState: UiStateService,
    public tabsService: TabsService,
    private loading: LoadingService
  ) { 
    this.page = computed(() => this.tabsService.libraryState().page);
    this.perPage = computed(() => this.tabsService.libraryState().perPage);

    effect(() => {
      const existingIds = this.tabsService.allTabIdsState();

      this.selectedIds.update(current =>
        new Set([...current].filter(id => existingIds.has(id)))
      );
    });
  }

  retryLoad() {
    void this.tabsService.refresh();
  }

  enterSelectionMode(): void {
    this.clearSelection();
    this.selectionMode.set(true);
  }

  exitSelectionMode(): void {
    this.clearSelection();
    this.selectionMode.set(false);
  }

  toggleSelection(id: number): void {
    if (!id) return;

    this.selectedIds.update(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  selectPage(): void {
    const pageIds = this.tabsService.tabsState()
      .map(({ tab }) => tab.id)
      .filter((id): id is number => id !== undefined);

    this.selectedIds.update(current => new Set([...current, ...pageIds]));
  }

  selectAll(): void {
    this.selectedIds.set(new Set(this.tabsService.allTabIdsState()));
  }

  clearSelection(): void {
    this.selectedIds.set(new Set());
  }

  openDeleteWindow(): void {
    if (this.isDeleting() || !this.selectedIds().size) return;

    this.deleteDialogIds.set(new Set(this.selectedIds()));
    this.deleteError.set(null);
  }

  closeDeleteWindow(): void {
    if (this.isDeleting()) return;

    this.resetDeleteWindow();
  }

  async confirmDelete(): Promise<void> {
    const confirmedIds = this.deleteDialogIds();
    if (this.isDeleting() || !confirmedIds) return;

    // Set the guard before the first await so rapid confirmation cannot start
    // a second transaction for the same snapshot.
    this.isDeleting.set(true);
    this.deleteError.set(null);
    this.loading.show();

    try {
      await this.tabsService.deleteTabs(confirmedIds);
      this.resetDeleteWindow();
      this.exitSelectionMode();
    } catch (error) {
      console.error('Failed to delete selected manga', error);
      this.deleteError.set('errors.deleteFailed');
    } finally {
      this.isDeleting.set(false);
      this.loading.hide();
    }
  }

  private resetDeleteWindow(): void {
    this.deleteDialogIds.set(null);
    this.deleteError.set(null);
  }

  onSelectionAction(value: string | null): void {
    if (value === 'page') this.selectPage();
    else if (value === 'all') this.selectAll();
    else if (value === 'clear') this.clearSelection();
  }

  onPageChange(event: { page: number; perPage: number }) {
    this.uiState.saveState(event);

    this.tabsService.setPaging(
      event.page, 
      event.perPage);
  }

  onTabSelected(id: number) {
    this.mangaSelected.emit(id);
  }

  onMangaToEditSelected(tab: Tab) {
    this.tab = tab;
    this.openEditWindow();
  }

  openEditWindow() {
    this.showEditWindow = true;
  }

  onEditWindowClose() {
    this.showEditWindow = false;
  }

  onSearch(event: {
    tokens: SearchToken[];
    query: string;
  }) {

    // The search input also emits its initial value after the debounce.
    if (event.query === this.tabsService.searchQueryState()) return;
    this.tabsService.filterByTokens(
      event.tokens,
      event.query
    );
  }
}
