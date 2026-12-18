import { Component, EventEmitter, Output, computed, signal } from '@angular/core';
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
    MolvModule
  ]
})
export class MangaHomeComponent {

  @Output() mangaSelected = new EventEmitter<number | null>();

  readonly page;
  readonly perPage;

  showEditWindow = false;
  tab: Tab | null = null;
  readonly selectionMode = signal(false);

  constructor(
    private uiState: UiStateService,
    public tabsService: TabsService
  ) { 
    this.page = computed(() => this.tabsService.libraryState().page);
    this.perPage = computed(() => this.tabsService.libraryState().perPage);
  }

  retryLoad() {
    void this.tabsService.refresh();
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
