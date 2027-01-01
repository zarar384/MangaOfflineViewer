import { FileFormat } from '../enums/file-format';
import { ViewMod } from '../enums/viewmod.enum';

// Identify library backups independently from per-manga structure metadata.
export const LIBRARY_BACKUP_METADATA_MARKER = 'molv-library-backup';
// Add a new parser for future versions without changing version 1.
export const LIBRARY_BACKUP_METADATA_VERSION = 1;

export interface LibraryBackupReadingProgressMetadata {
  // Count pages from 1 across all chapters.
  // If chapter 1 has three pages, chapter 2 starts at page 4.
  pageNumber: number;
  // Keep the reading position within the page unchanged.
  progress: number;
  lastReadAt: number;
}

export interface LibraryBackupBookmarkMetadata {
  // Page numbers follow the same global export order as reading progress.
  pageNumber: number;
  title: string;
  createdAt: number;
}

export interface LibraryBackupMangaMetadata {
  // Store the actual archive entry name; two manga can share one title.
  file: string;
  name: string;
  description: string | null;
  mode: ViewMod.Single | ViewMod.Chapters;
  isBlurred: boolean;
  createdAt: number | null;
  updatedAt: number | null;
  artists: string[];
  tags: string[];
  readingProgress: LibraryBackupReadingProgressMetadata | null;
  bookmarks: LibraryBackupBookmarkMetadata[];
}

export interface LibraryBackupMetadata {
  // The marker and version allow Restore to reject unrelated or newer data.
  marker: typeof LIBRARY_BACKUP_METADATA_MARKER;
  version: typeof LIBRARY_BACKUP_METADATA_VERSION;
  exportedAt: string;
  // All manga entries in one backup use the same exported file format.
  format: FileFormat;
  mangas: LibraryBackupMangaMetadata[];
}

export function createLibraryBackupMetadata(
  format: FileFormat,
  mangas: LibraryBackupMangaMetadata[],
  exportedAt = new Date().toISOString()
): LibraryBackupMetadata {
  return {
    marker: LIBRARY_BACKUP_METADATA_MARKER,
    version: LIBRARY_BACKUP_METADATA_VERSION,
    exportedAt,
    format,
    mangas
  };
}
