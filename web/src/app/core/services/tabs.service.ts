import { Injectable, signal, effect, computed } from '@angular/core';
import { TabsRepository } from '../repositories/tabs.repository';
import { ObjectUrlService } from './object-url.service';
import { UiStateService } from './ui-state.service';
import { ViewMod } from '../../shared/enums/viewmod.enum';
import { DEFAULT_PREVIEW } from '../../../assets/assets.config';
import { ReaderService } from './reader.service';
import { PagesRepository } from '../repositories/pages.repository';
import { MangaDraftService } from './manga-draft.service';
import { UserTabsRepository } from '../repositories/usertab.repository';
import { UserTab } from '../models/usertab';
import { Tab } from '../models/tab.model';
import { PageMeta } from 'src/app/shared/models/page-meta.model';
import { SearchTagKey, SearchToken, SearchTokenType } from 'src/app/shared/models/search-token.model';
import { ArtistsRepository } from '../repositories/artist.repository';
import { TagsRepository } from '../repositories/tags.repository';
import { ChaptersRepository } from '../repositories/chapters.repository';
import { ReadingProgressRepository } from '../repositories/reading-progress.repository';
import { ImagePipelineService } from '../../features/reader/engine/image-pipeline.service';
import { StorageInfoService } from './storage-info.service';

const PREVIEW_KEY_PREFIX = 'preview:';

export type LibraryLoadStatus = 'loading' | 'refreshing' | 'ready' | 'empty' | 'error';
// keep cards and pagination in one published snapshot
type LibraryTab = { tab: Tab; previewUrl: string; previewOwner: string };
type LibraryState = {
  tabs: LibraryTab[];
  totalTabs: number;
  page: number;
  perPage: number;
  status: LibraryLoadStatus;
};

@Injectable({ providedIn: 'root' })
export class TabsService {

  private page = signal(1);
  readonly pageState = this.page.asReadonly();

  private perPage = signal(10);
  readonly perPageState = this.perPage.asReadonly();

  // ignore results from older list requests
  private loadToken = 0;
  private openToken = 0;

  private hydrated = signal(false);

  private userTabs = signal<UserTab[]>([]);
  readonly userTabsState = this.userTabs.asReadonly();

  // single source for cards, pagination and load state
  private library = signal<LibraryState>({
    tabs: [],
    totalTabs: 0,
    page: 1,
    perPage: 10,
    status: 'loading'
  });
  readonly libraryState = this.library.asReadonly();
  readonly tabsState = computed(() => this.library().tabs);
  readonly totalTabsState = computed(() => this.library().totalTabs);

  private allTabIds = signal<ReadonlySet<number>>(new Set());
  readonly allTabIdsState = this.allTabIds.asReadonly();
  private blurredTabIds = signal<ReadonlySet<number>>(new Set());
  readonly blurredTabIdsState = this.blurredTabIds.asReadonly();

  private activeTabId = signal<number | null>(null);
  readonly activeTabIdState = this.activeTabId.asReadonly();

  private searchTokens = signal<SearchToken[]>([]);
  private searchQuery = signal('');
  readonly searchQueryState = this.searchQuery.asReadonly();

  constructor(
    private repo: TabsRepository,
    private url: ObjectUrlService,
    private uiState: UiStateService,
    private pagesRepo: PagesRepository,
    private progressRepo: ReadingProgressRepository,
    private images: ImagePipelineService,
    private chaptersRepo: ChaptersRepository,
    private reader: ReaderService,
    private draftService: MangaDraftService,
    private userTabsRepo: UserTabsRepository,
    private artistsRepo: ArtistsRepository,
    private tagsRepo: TagsRepository,
    private storageInfo: StorageInfoService
  ) {
    const savedActive = this.uiState.getValue<number>('activeTabId');
    if (savedActive !== null) {
      this.activeTabId.set(savedActive);
    }

    effect(() => {
      const active = this.activeTabId();
      this.uiState.saveState({ activeTabId: active });
    });

    effect(() => {
      if (!this.hydrated()) return;

      // search and visibility filters must start a new list request
      this.searchTokens();
      this.uiState.hideBlurredContent();
      this.load(this.page(), this.perPage());
    });
  }

  async getTabById(id: number): Promise<Tab | null> {
    const tab = await this.repo.get(id);
    if (!tab) return null;

    return tab;
  }

  async createTab(tab: Tab) {
    const created = await this.repo.add(tab);
    await this.refresh();
    return created;
  }

  async updateTab(tab: Tab) {
    await this.repo.update(tab);
    await this.syncExistingUserTab(tab.id!);
    await this.refresh();
  }

  async syncExistingUserTab(tabId: number) {
    const updated = await this.userTabsRepo.updateByTabId(tabId);
    if (!updated) return;

    this.userTabs.update(tabs =>
      tabs.map(tab => tab.id === updated.id ? updated : tab)
    );
  }

  async deleteTab(id: number) {
    await this.deleteTabs(id);
  }

  async deleteTabs(ids: number | ReadonlySet<number>): Promise<void> {
    await this.repo.delete(ids);

    // The transaction is already committed; refresh and storage failures must
    // not be reported to the user as if the manga records were not deleted.
    try {
      await this.refresh();
    } catch (error) {
      console.error('Failed to refresh manga library after delete', error);
    }

    try {
      await this.storageInfo.refresh();
    } catch (error) {
      console.error('Failed to refresh storage usage after delete', error);
    }
  }

  async deleteChapter(chapterId: number) {
    await this.chaptersRepo.delete(chapterId);
  }

  filterByTokens(
    tokens: SearchToken[],
    query: string
  ) {
    this.searchTokens.set(tokens);
    this.searchQuery.set(query);

    this.page.set(1); // reset to first page in pagination
  }

  setSearchQuery(query: string) {
    this.searchQuery.set(query);
  }

  hydrate(page: number, perPage: number) {
    this.page.set(page);
    this.perPage.set(perPage);
    this.hydrated.set(true);
  }

  setPaging(page: number, perPage: number) {
    this.page.set(page);
    this.perPage.set(perPage);
  }

  setActiveTab(id: number | null) {
    this.activeTabId.set(id);
  }

  getActiveTabId() {
    return this.activeTabId();
  }

  async createUserTab(tabId: number) {
    const existing = await this.userTabsRepo.get(tabId);
    if (existing) return;

    const tab = await this.getTabById(tabId);
    if (!tab) throw new Error(`Tab with id ${tabId} not found`);

    const newTab: UserTab = {
      name: tab.name || `Tab ${tabId}`,
      tabId,
      createdAt: Date.now()
    };

    await this.userTabsRepo.put(newTab);

    this.userTabs.update(tabs => [...tabs, newTab]);
  }

  async deleteUserTab(tabId: number) {
    await this.userTabsRepo.delete(tabId);

    this.userTabs.update(tabs =>
      tabs.filter(t => t.tabId !== tabId)
    );
  }

  async setBlurred(id: number, isBlurred: boolean): Promise<void> {
    await this.repo.setBlurred(id, isBlurred);

    // blure does not change preview content
    await this.load(this.page(), this.perPage());
  }

  /* FLOW
    Load manga
    Filter out hidden manga
    Load required artists or tags
    Sort
    Apply search
    Validate page number
    Apply pagination
    Prepare previews
    Publish results
  */
  private async load(page: number, perPage: number) {
    const requestId = ++this.loadToken;
    let loadingTabs: Tab[] = [];

    // normalize search query (trim + lowercase)
    const tokens = this.searchTokens();
    const hideBlurredManga = this.uiState.hideBlurredContent();

    // reject results when request parameters have changed
    const isCurrentRequest = () =>
      requestId === this.loadToken &&
      page === this.page() &&
      perPage === this.perPage() &&
      tokens === this.searchTokens() &&
      hideBlurredManga === this.uiState.hideBlurredContent();

    // keep the published page visible while its replacement is loading
    this.library.update(current => ({
      ...current,
      status: current.tabs.length ? 'refreshing' : 'loading'
    }));

    // request-scoped owner keeps stale requests from releasing visible previews
    const loadingOwner = (id: number) => `tabs-list-load:${requestId}:${id}`;
    try {
      let allTabs = await this.repo.getAll();
      if (!isCurrentRequest()) return;

      const allTabIds = new Set<number>();
      const blurredTabIds = new Set<number>();
      for (const tab of allTabs) {
        if (tab.id === undefined) continue;
        allTabIds.add(tab.id);
        if (tab.isBlurred === true) blurredTabIds.add(tab.id);
      }

      if (hideBlurredManga) {
        allTabs = allTabs.filter(tab => !tab.isBlurred);
      }

      const artistMap = new Map<number, string[]>();
      const tagMap = new Map<number, string[]>();

      const hasArtistToken = tokens.some(token =>
        token.type === SearchTokenType.Tag &&
        token.key === SearchTagKey.Artist
      );
      const hasTagToken = tokens.some(token =>
        token.type === SearchTokenType.Tag &&
        token.key === SearchTagKey.Tags
      );

      // metadata is needed only by matching typed search tokens
      if (hasArtistToken) {
        const ids = [...new Set(allTabs.flatMap(tab => tab.artistIds ?? []))];
        const artists = ids.length ? await this.artistsRepo.getByIds(ids) : [];
        const namesById = new Map(
          artists.map(artist => [artist.id!, (artist.normalized ?? artist.name).toLowerCase()])
        );

        allTabs.forEach(tab => artistMap.set(
          tab.id!,
          (tab.artistIds ?? [])
            .map(id => namesById.get(id))
            .filter((name): name is string => name !== undefined)
        ));
      }

      if (hasTagToken) {
        const ids = [...new Set(allTabs.flatMap(tab => tab.tagIds ?? []))];
        const tags = ids.length ? await this.tagsRepo.getByIds(ids) : [];
        const namesById = new Map(
          tags.map(tag => [tag.id!, (tag.normalized ?? tag.name).toLowerCase()])
        );

        allTabs.forEach(tab => tagMap.set(
          tab.id!,
          (tab.tagIds ?? [])
            .map(id => namesById.get(id))
            .filter((name): name is string => name !== undefined)
        ));
      }

      if (!isCurrentRequest()) return;

      allTabs = [...allTabs].sort((a, b) =>
        (b.updatedAt ?? b.createdAt ?? b.id ?? 0) -
        (a.updatedAt ?? a.createdAt ?? a.id ?? 0)
      );

      if (tokens.length) {
        allTabs = allTabs.filter(tab => {
          const name = (tab.name ?? '').toLowerCase();
          const artists = artistMap.get(tab.id!) ?? [];
          const tags = tagMap.get(tab.id!) ?? [];

          return tokens.every(token => {
            if (token.type === SearchTokenType.Text) {
              return name.includes(token.value.toLowerCase());
            }
            if (token.type === SearchTokenType.Tag && token.key === SearchTagKey.Artist) {
              return artists.some(a => a.includes(token.value.toLowerCase()));
            }
            if (token.type === SearchTokenType.Tag && token.key === SearchTagKey.Tags) {
              return tags.some(t => t.includes(token.value.toLowerCase()));
            }
            return true;
          });
        });
      }

      if (!isCurrentRequest()) return;

      const total = allTabs.length;
      const lastPage = Math.max(1, Math.ceil(total / perPage));
      const currentPage = Math.min(Math.max(1, page), lastPage);

      // search or filtering can move the requested page out of range
      if (currentPage !== page) {
        this.page.set(currentPage);
        this.uiState.saveState({ page: currentPage });
        return;
      }

      const start = (currentPage - 1) * perPage;
      loadingTabs = allTabs.slice(start, start + perPage);

      const previewData = await Promise.all(
        loadingTabs.map(async tab => ({
          tab,
          previewUrl: await this.buildPreview(tab, loadingOwner(tab.id!)),
          previewOwner: loadingOwner(tab.id!)
        }))
      );
      const userTabs = await this.userTabsRepo.getAll();

      if (!isCurrentRequest()) {
        loadingTabs.forEach(tab => this.releasePreview(tab, loadingOwner(tab.id!)));
        return;
      }

      // publish all list data atomically, then release owners from the previous view
      const previousTabs = this.library().tabs;
      this.library.set({
        tabs: previewData,
        totalTabs: total,
        page: currentPage,
        perPage,
        status: previewData.length ? 'ready' : 'empty'
      });
      this.allTabIds.set(allTabIds);
      this.blurredTabIds.set(blurredTabIds);

      previousTabs.forEach(({ tab, previewOwner }) => this.releasePreview(tab, previewOwner));
      this.url.pruneUnownedByPrefix(PREVIEW_KEY_PREFIX);

      this.userTabs.set(userTabs);
      loadingTabs = [];
    } catch (error) {
      // a failed request must only release urls owned by that request
      loadingTabs.forEach(tab => {
        this.releasePreview(tab, loadingOwner(tab.id!));
      });
      if (!isCurrentRequest()) return;

      console.error('Failed to load manga library', error);
      this.library.update(current => ({ ...current, status: 'error' }));
    }
  }

  async refresh() {
    await this.load(this.page(), this.perPage());
  }

  public async buildPreview(tab: Tab, owner = 'shared'): Promise<string> {
    // already a URL string
    if (typeof tab.preview === 'string') {
      this.releasePreview(tab, owner);
      return tab.preview;
    }

    // create a new
    if (tab.preview instanceof Blob) {
      return this.url.acquireUrl(
        `${PREVIEW_KEY_PREFIX}${tab.id ?? tab.name}`,
        tab.preview,
        owner
      );
    }

    this.releasePreview(tab, owner);
    return tab.preview ?? DEFAULT_PREVIEW;
  }

  releasePreview(tab: Tab, owner: string) {
    this.url.releaseUrl(`${PREVIEW_KEY_PREFIX}${tab.id ?? tab.name}`, owner);
  }

  /** Resolve card numbers from the same ordering used by the reader and chapter list. */
  async getCardProgress(tab: Tab) {
    if (tab.id == null) return null;
    try {
      const saved = await this.progressRepo.get(tab.id);
      if (!saved) return null;

      const single = tab.mode === ViewMod.Single;
      const chapters = single ? [] : await this.chaptersRepo.getAll(tab.id);
      const index = single ? 0 : chapters.findIndex(chapter => chapter.id === saved.chapterId);
      if (index < 0) return null;

      const current = await this.pagesRepo.getCardPosition(tab.id, saved.pageId, chapters, index);
      if (!current) return null;
      const { page, pages, position, total } = current;
      return { page, pages, chapter: single ? null : index + 1, chapters: chapters.length, percent: position / total * 100 };
    } catch (error) {
      console.warn('Failed to load card progress', error);
      return null;
    }
  }

  /** Let the initial scroll reach the end of a chapter before the first viewport measurement. */
  private async prepareResume(pages: PageMeta[], index: number, request: number): Promise<void> {
    const target = pages[index];
    const chapterId = target.chapterId;
    if (chapterId && pages.length - index <= ReaderService.CHAPTER_TRIGGER) {
      const next = await this.chaptersRepo.getNextChapter(chapterId);
      if (next?.id) pages.push(...await this.pagesRepo.getMetaByChapter(next.id));
    }

    // Late image sizing above the target would move it after positioning.
    const radius = ReaderService.MAX_LOAD;
    if (chapterId && index < radius && (!target.width || !target.height)) {
      const prev = await this.chaptersRepo.getPrevChapter(chapterId);
      if (prev?.id) {
        const before = await this.pagesRepo.getMetaByChapter(prev.id);
        pages.unshift(...before);
        index += before.length;
      }
    }
    for (const page of pages.slice(Math.max(0, index - radius), index + radius)) {
      if (request !== this.openToken) return;
      if (!(page.width && page.width > 0 && page.height && page.height > 0)) {
        await this.images.measurePage(page);
      }
    }
  }

  async open({
    mangaId = null,
    pageId = null,
    chapterId = null
  }: {
    mangaId: number | null;
    pageId?: number | null;
    chapterId?: number | null;
  }) {

    const request = ++this.openToken;
    this.draftService.clear();
    this.reader.close();

    if (!mangaId) {
      await this.setSelectedManga(null);
      return;
    }

    const tab = await this.getTabById(mangaId);
    if (request !== this.openToken) return;
    if (!tab) {
      await this.setSelectedManga(null);
      return;
    }

    // open chapter view
    if (tab.mode === ViewMod.Chapters && chapterId === null) {
      await this.setSelectedManga(mangaId, ViewMod.Chapters);
      return;
    }

    // An explicit page always wins, even if it is the saved page.
    const [pages, saved] = await Promise.all([
      chapterId ? this.pagesRepo.getMetaByChapter(chapterId) : this.pagesRepo.getMeta(mangaId),
      pageId == null ? this.progressRepo.get(mangaId) : undefined
    ]);
    if (request !== this.openToken || !pages.length) return;

    const index = saved && saved.chapterId === chapterId
      ? pages.findIndex(page => page.id === saved.pageId && page.tabId === mangaId)
      : -1;
    const resume = index >= 0 ? saved : undefined;
    const currentPageId = pageId ?? resume?.pageId ?? pages[0].id;
    if (resume && (this.uiState.getValue<string>('readerMode') ?? 'scroll') === 'scroll') {
      await this.prepareResume(pages, index, request).catch(error =>
        console.warn('Failed to prepare the saved viewport', error)
      );
      if (request !== this.openToken) return;
    }

    // open reader 
    this.reader.open({
      mangaId,
      chapterId,
      pages,
      currentPageId,
      progress: resume?.progress
    });

    // set mode in UI
    await this.setSelectedManga(mangaId, ViewMod.Single);
  }

  // UI STATE INTERACTIONS
  private async setSelectedManga(mangaId: number | null, mod: ViewMod | null = null) {
    {
      // if no mangaId is provided, navigate to home and clear selection
      if (!mangaId) {
        this.uiState.navigate(ViewMod.Home);
        this.uiState.setSelectedManga(null);
        return;
      }

      // Ignore a lookup superseded by another tab or a return to the library.
      const request = this.openToken;
      const tab = await this.getTabById(mangaId);
      if (request !== this.openToken) return;
      if (!tab) {
        this.uiState.navigate(ViewMod.Home);
        this.uiState.setSelectedManga(null);
        return;
      }

      // set the selected manga in UI state and navigate based on tab mode
      this.uiState.setSelectedManga(mangaId);

      const mode = mod ?? tab.mode ?? ViewMod.Single;

      if (mode === ViewMod.Chapters)
        this.uiState.navigate(ViewMod.Chapters);
      else {
        this.uiState.navigate(ViewMod.Single);
      }

      this.setActiveTab(mangaId);
    }
  }

}
