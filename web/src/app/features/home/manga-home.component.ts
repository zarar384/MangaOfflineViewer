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
import { BulkActionWindowComponent, type BulkAction } from '../windows/bulk-action-window/bulk-action-window.component';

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
    BulkActionWindowComponent
  ]
})
export class MangaHomeComponent {

  @Output() mangaSelected = new EventEmitter<number | null>();
  @ViewChild('deleteButton') deleteButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('saveZipButton') saveZipButton?: ElementRef<HTMLButtonElement>;

  readonly page;
  readonly perPage;

  showEditWindow = false;
  tab: Tab | null = null;
  readonly selectionMode = signal(false);
  readonly selectedIds = signal<ReadonlySet<number>>(new Set());
  readonly bulkAction = signal<BulkAction | null>(null);
  readonly bulkDialogIds = signal<ReadonlySet<number> | null>(null);
  readonly showBulkWindow = computed(() => this.bulkAction() !== null);

  constructor(
    private uiState: UiStateService,
    public tabsService: TabsService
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

  get bulkReturnFocus(): HTMLElement | null {
    return this.bulkAction() === 'delete'
      ? this.deleteButton?.nativeElement ?? null
      : this.saveZipButton?.nativeElement ?? null;
  }

  openBulkWindow(action: BulkAction): void {
    if (!this.selectedIds().size) return;

    // Keep the confirmed selection stable while the dialog is open.
    this.bulkDialogIds.set(new Set(this.selectedIds()));
    this.bulkAction.set(action);
  }

  onBulkWindowClose(): void {
    this.bulkAction.set(null);
    this.bulkDialogIds.set(null);
  }

  onBulkOperationFinished(action: BulkAction): void {
    // Keep the selection after export so the same titles
    // can be deleted without selecting them again.
    if (action === 'delete') this.exitSelectionMode();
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
