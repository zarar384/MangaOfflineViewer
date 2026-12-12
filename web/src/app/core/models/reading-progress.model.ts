export interface ReadingProgress {
  tabId: number;
  chapterId: number | null;
  pageId: number;
  progress: number;
  lastReadAt: number;
}
