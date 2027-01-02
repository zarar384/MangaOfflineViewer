import { Injectable } from '@angular/core';
import { Zip, ZipDeflate, ZipPassThrough, ZipInputFile } from 'fflate';
import { Tab } from '../models/tab.model';
import { Page } from '../models/page.model';
import { detectImageFormat, ImageFormat, imageFormatFromFilename, imageFormatFromMime } from '../../shared/utils/image-format';
import { isIOS } from '../../shared/utils/constants';
import { FileFormat } from 'src/app/shared/enums/file-format';
import { ChaptersRepository } from '../repositories/chapters.repository';
import { PagesRepository } from '../repositories/pages.repository';
import { ViewMod } from '../../shared/enums/viewmod.enum';
import { MangaStructureMetadata, MANGA_STRUCTURE_METADATA_MARKER, MANGA_STRUCTURE_METADATA_VERSION } from '../../shared/models/manga-structure-metadata';
import { Chapter } from '../models/chapter.model';
import { createQPEncodeState, encodeQuotedPrintableChunk, finalizeQPEncode } from '../../shared/utils/quoted-printable-stream';
import { createBase64EncodeState, encodeBase64Chunk, finalizeBase64Encode, createBase64DecodeState, decodeBase64Chunk } from '../../shared/utils/base64-stream';
import { ExportOutput } from '../../shared/utils/export-output';
import type { ExportWriter } from '../../shared/utils/export-writer';
import { ZIP_LIMITS } from '../../shared/utils/zip-format';
import { ArtistsRepository } from '../repositories/artist.repository';
import { TagsRepository } from '../repositories/tags.repository';
import { ReadingProgressRepository } from '../repositories/reading-progress.repository';
import { BookmarksRepository } from '../repositories/bookmark.repository';
import {
    createLibraryBackupMetadata,
    LibraryBackupMangaMetadata
} from '../../shared/models/library-backup-metadata';
import { TabsRepository } from '../repositories/tabs.repository';
import { Zip64Writer } from '../../shared/utils/zip64-writer';

type ExportPage = { id: number; chapterId?: number };
type ExportStructure = { pages: ExportPage[]; chapters: Chapter[] };
export type LibraryBackupExportProgress = {
    manga: number;
    mangas: number;
    pages: number;
    totalPages: number;
    finalizing: boolean;
};
export type LibraryBackupProgressCallback = (progress: LibraryBackupExportProgress) => void;

const EXPORT_CHUNK_BYTES = 256 * 1024;
const DATA_URL_HEADER = /^data:([^;]+);base64,/;
export const LIBRARY_BACKUP_FILENAME = 'MangaOfflineViewer_backup.zip';

function encodeMhtmlSubject(name: string, encoder: TextEncoder): string {
    const subject = name.replace(/[\x00-\x1f\x7f]+/g, ' ');
    if (subject.length <= 67 && !/[<=\x7f-\uffff]/.test(subject)) return subject;

    // The scanner also sees headers. Encode names that might look like body markers,
    // keeping each RFC 2047 word and the Subject line within their size limits.
    const bytes = encoder.encode(subject);
    const words: string[] = [];
    for (let offset = 0; offset < bytes.length;) {
        let end = Math.min(offset + 39, bytes.length);
        while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
        const encoded = btoa(String.fromCharCode(...bytes.subarray(offset, end)));
        words.push(`=?UTF-8?B?${encoded}?=`);
        offset = end;
    }
    return words.join('\r\n ');
}

@Injectable({ providedIn: 'root' })
export class ExportService {
    private exporting = false;

    constructor(
        private chaptersRepo: ChaptersRepository,
        private pagesRepo: PagesRepository,
        private artistsRepo: ArtistsRepository,
        private tagsRepo: TagsRepository,
        private progressRepo: ReadingProgressRepository,
        private bookmarksRepo: BookmarksRepository,
        private tabsRepo: TabsRepository
    ) { }

    async exportManga(tab: Tab | null, format: FileFormat): Promise<void> {
        if (!tab) return;
        await this.runExport(format, async output => {
            const structure = await this.getExportStructure(tab);
            await this.writeManga(tab, format, output, structure);
            return this.getExportFile(tab, format);
        });
    }

    async exportLibraryBackup(
        selectedIds: ReadonlySet<number>,
        format: FileFormat,
        handle?: FileSystemFileHandle,
        onProgress?: LibraryBackupProgressCallback,
        signal?: AbortSignal
    ): Promise<void> {
        // Capture the selection before the first asynchronous operation.
        // Changes in the library must not affect the current backup.
        const ids = [...selectedIds];
        if (!ids.length) return;

        await this.runExport(format, async output => {
            const archive = new Zip64Writer(output);
            const mangas: LibraryBackupMangaMetadata[] = [];
            const usedFiles = new Set<string>();

            // Write one manga at a time to keep memory usage independent
            // of the number of selected titles.
            for (const [index, id] of ids.entries()) {
                signal?.throwIfAborted();
                const tab = await this.tabsRepo.get(id);
                if (!tab) {
                    throw new Error(`Cannot create library backup: selected manga ${id} no longer exists.`);
                }

                const { filename } = this.getExportFile(tab, format);
                const file = this.getUniqueExportFile(filename, usedFiles);
                usedFiles.add(file.toLowerCase());
                const metadata = await archive.addFile(
                    file,
                    entry => this.writeLibraryBackupManga(
                        tab,
                        format,
                        entry,
                        file,
                        (pages, totalPages) => onProgress?.({
                            manga: index + 1,
                            mangas: ids.length,
                            pages,
                            totalPages,
                            finalizing: false
                        }),
                        signal
                    )
                );
                mangas.push(metadata);
            }

            signal?.throwIfAborted();
            // Page progress ends before central-directory and destination close work begins.
            onProgress?.({ manga: ids.length, mangas: ids.length, pages: 0, totalPages: 0, finalizing: true });
            // Write the manifest last. Only successfully exported manga
            // can be referenced by the backup metadata.
            const metadata = createLibraryBackupMetadata(format, mangas);
            await archive.addFile('.molv/library.json', entry =>
                this.writeUtf8Chunks(JSON.stringify(metadata), chunk => entry.write(chunk))
            );
            await archive.finish();

            return { filename: LIBRARY_BACKUP_FILENAME, mimeType: 'application/zip' };
        }, handle, signal);
    }

    // Keep content generation independent from downloading so a caller can route
    // one manga through another sequential writer without changing either format.
    private async writeManga(
        tab: Tab,
        format: FileFormat,
        output: ExportWriter,
        structure: ExportStructure,
        requireComplete = false,
        onPageProcessed?: (pages: number) => void,
        signal?: AbortSignal
    ): Promise<void> {
        if (format === FileFormat.MHTML) {
            await this.exportMHTML(tab, structure, output, requireComplete, onPageProcessed, signal);
        } else {
            await this.exportArchive(tab, structure, output, requireComplete, onPageProcessed, signal);
        }
    }

    async writeLibraryBackupManga(
        tab: Tab,
        format: FileFormat,
        output: ExportWriter,
        file: string,
        onPageProgress?: (pages: number, totalPages: number) => void,
        signal?: AbortSignal,
    ): Promise<LibraryBackupMangaMetadata> {
        // Treat older manga without a mode as Single before looking up pages.
        // Otherwise the export looks for chapters and can miss every page.
        const backupTab: Tab = tab.mode === undefined ? { ...tab, mode: ViewMod.Single } : tab;
        // Use one page order for the file, bookmarks and reading position.
        const structure = await this.getExportStructure(backupTab);
        signal?.throwIfAborted();
        // Reuse the structure already needed for backup metadata and page ordering.
        onPageProgress?.(0, structure.pages.length);
        await this.writeManga(
            backupTab,
            format,
            output,
            structure,
            true,
            pages => onPageProgress?.(pages, structure.pages.length),
            signal
        );
        // Build metadata only after every page has been written.
        const metadata = await this.prepareLibraryBackupManga(backupTab, file, structure);
        signal?.throwIfAborted();
        return metadata;
    }

    private async prepareLibraryBackupManga(
        tab: Tab,
        file: string,
        structure: ExportStructure
    ): Promise<LibraryBackupMangaMetadata> {
        if (tab.id === undefined) throw new Error(`Cannot prepare backup metadata for unsaved manga "${tab.name}".`);

        const [artists, tags, progress, bookmarks] = await Promise.all([
            this.artistsRepo.getByIds(tab.artistIds ?? []),
            this.tagsRepo.getByIds(tab.tagIds ?? []),
            this.progressRepo.getForBackup(tab.id),
            this.bookmarksRepo.getAll(tab.id)
        ]);

        // Database IDs are local to one IndexedDB instance.
        // Page numbers stay valid when the manga is restored into another database.
        const pageNumbers = new Map<number, number>();
        structure.pages.forEach((page, index) => pageNumbers.set(page.id, index + 1));

        const progressPageNumber = progress ? pageNumbers.get(progress.pageId) : undefined;
        if (progress && progressPageNumber === undefined) {
            throw new Error(`Cannot back up reading progress for "${tab.name}": page ${progress.pageId} is not in the export.`);
        }

        const backupBookmarks = bookmarks.map(bookmark => {
            const pageNumber = pageNumbers.get(bookmark.pageId);
            if (pageNumber === undefined) {
                throw new Error(`Cannot back up bookmark "${bookmark.title ?? bookmark.id ?? bookmark.pageId}": page ${bookmark.pageId} is not in the export.`);
            }
            return {
                pageNumber,
                title: bookmark.title ?? '',
                createdAt: bookmark.createdAt
            };
        });

        return {
            file,
            name: tab.name,
            description: tab.description ?? null,
            mode: tab.mode!,
            isBlurred: tab.isBlurred === true,
            createdAt: tab.createdAt ?? null,
            updatedAt: tab.updatedAt ?? null,
            artists: artists.map(artist => artist.name),
            tags: tags.map(tag => tag.name),
            readingProgress: progress ? {
                pageNumber: progressPageNumber!,
                progress: progress.progress,
                lastReadAt: progress.lastReadAt
            } : null,
            bookmarks: backupBookmarks
        };
    }

    private getExportFile(tab: Tab, format: FileFormat): { filename: string; mimeType: string } {
        const name = tab.name.replace(/[^a-zA-Z0-9А-Яа-яЁё]/gi, '_');
        return {
            filename: `${format === FileFormat.MHTML ? name.toLowerCase() : name}.${format}`,
            mimeType: format === FileFormat.MHTML ? 'message/rfc822' : 'application/zip'
        };
    }

    private async runExport(
        format: FileFormat,
        create: (output: ExportOutput) => Promise<{ filename: string; mimeType: string }>,
        handle?: FileSystemFileHandle,
        signal?: AbortSignal
    ): Promise<void> {
        if (this.exporting) throw new Error('An export is already in progress.');
        if (![FileFormat.MHTML, FileFormat.ZIP, FileFormat.CBZ].includes(format)) {
            throw new Error(`Unsupported export format: ${format}`);
        }

        this.exporting = true;
        let output: ExportOutput | undefined;
        try {
            output = await ExportOutput.create(handle, signal);
            signal?.throwIfAborted();
            const download = await create(output);
            signal?.throwIfAborted();
            await output.download(download.filename, download.mimeType);
        } catch (error) {
            try {
                await output?.abort();
            } catch (abortError) {
                console.warn('Export cleanup failed:', abortError);
            }
            // Let callers handle failure; never report a failed/truncated download as success.
            throw error;
        } finally {
            this.exporting = false;
        }
    }

    private getUniqueExportFile(filename: string, usedFiles: ReadonlySet<string>): string {
        if (!usedFiles.has(filename.toLowerCase())) return filename;

        const extensionOffset = filename.lastIndexOf('.');
        const stem = extensionOffset > 0 ? filename.slice(0, extensionOffset) : filename;
        const extension = extensionOffset > 0 ? filename.slice(extensionOffset) : '';
        for (let suffix = 2; ; suffix++) {
            // Store the final entry name so Restore can find the correct
            // file even when several manga share the same title.
            const candidate = `${stem}_${suffix}${extension}`;
            if (!usedFiles.has(candidate.toLowerCase())) return candidate;
        }
    }

    private async writeUtf8Chunks(
        text: string,
        write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>
    ): Promise<void> {
        const encoder = new TextEncoder();
        // Preserve surrogate pairs while keeping metadata work bounded by chunk size.
        for (let offset = 0; offset < text.length;) {
            let end = Math.min(offset + EXPORT_CHUNK_BYTES, text.length);
            if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
            await write(encoder.encode(text.slice(offset, end)));
            offset = end;
        }
    }

    private getExportPageSource(
        page: Page,
        index: number,
        requireComplete: boolean
    ): { src: Blob | string; dataUrl: RegExpExecArray | null } | undefined {
        const src = page.src;
        const dataUrl = isIOS && typeof src === 'string' ? DATA_URL_HEADER.exec(src) : null;
        const hasSupportedSource = src instanceof Blob || (typeof src === 'string' && !!dataUrl);
        if (!requireComplete && hasSupportedSource) return { src, dataUrl };
        if (!requireComplete) {
            console.warn(`Unsupported page source for page ${index + 1}`);
            return undefined;
        }

        let hasContent = src instanceof Blob && src.size > 0;
        if (!hasContent && typeof src === 'string' && dataUrl) {
            // Check only until the first payload byte; do not copy the base64 string.
            for (let offset = dataUrl[0].length; offset < src.length; offset++) {
                if (!/\s/.test(src[offset])) {
                    hasContent = true;
                    break;
                }
            }
        }
        if (hasSupportedSource && hasContent) return { src, dataUrl };

        const reason = src === undefined || src === null
            ? 'missing image source'
            : src instanceof Blob
                ? 'empty image'
                : typeof src === 'string'
                    ? 'empty or unsupported image source'
                    : 'unsupported image source';
        // A skipped page would shift bookmarks and reading progress on restore.
        throw new Error(`Cannot back up page ${index + 1}: ${reason}.`);
    }

    private async exportMHTML(
        tab: Tab,
        structure: ExportStructure,
        output: ExportWriter,
        requireComplete = false,
        onPageProcessed?: (pages: number) => void,
        signal?: AbortSignal
    ): Promise<void> {
        const encoder = new TextEncoder();
        const subject = encodeMhtmlSubject(tab.name, encoder);
        await output.write(encoder.encode(
            `From: <Saved by MHTML Viewer>\r\nSubject: ${subject}\r\nDate: ${new Date().toUTCString()}\r\n` +
            `MIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n`
        ));
        // Keep the legacy encoding and a single state across all page/chunk boundaries.
        let qpState = createQPEncodeState();
        const writeQP = async (text: string) => {
            for (let offset = 0; offset < text.length; offset += EXPORT_CHUNK_BYTES) {
                const result = encodeQuotedPrintableChunk(text.slice(offset, offset + EXPORT_CHUNK_BYTES), qpState);
                qpState = result.state;
                await output.write(encoder.encode(result.output));
            }
        };
        // HTML character references keep the title ASCII through the legacy QP codec.
        const title = tab.name.replace(/[&<>=\x00-\x1f\x7f-\u{10ffff}]/gu, character => `&#${character.codePointAt(0)};`);
        await writeQP(`<!DOCTYPE html>\n<html>\n<head>\n<title>${title}</title>\n<meta charset="utf-8">\n</head>\n<body>\n`);

        for (let i = 0; i < structure.pages.length; i++) {
            signal?.throwIfAborted();
            const page = await this.readPage(structure.pages[i]);
            const source = this.getExportPageSource(page, i, requireComplete);
            if (!source) {
                continue;
            }
            const { src, dataUrl } = source;
            const { mimeType } = await this.getPageImageFormat(src, dataUrl, page.name);
            await writeQP(`<div id="page-${i + 1}">\n<img src="data:${mimeType};base64,`);

            if (isIOS && typeof src === 'string' && dataUrl) {
                // Do not match/copy the whole payload or decode then re-encode the iOS string.
                for (let offset = dataUrl[0].length; offset < src.length; offset += EXPORT_CHUNK_BYTES) {
                    await writeQP(src.slice(offset, offset + EXPORT_CHUNK_BYTES));
                }
            } else if (src instanceof Blob) {
                let state = createBase64EncodeState();
                for (let offset = 0; offset < src.size; offset += EXPORT_CHUNK_BYTES) {
                    const bytes = new Uint8Array(await src.slice(offset, offset + EXPORT_CHUNK_BYTES).arrayBuffer());
                    const result = encodeBase64Chunk(bytes, state);
                    state = result.state;
                    await writeQP(result.output);
                }
                await writeQP(finalizeBase64Encode(state));
            }
            await writeQP(`" alt="Image ${i + 1}" style="display:block;margin:10px 0;">\n</div>\n\n`);
            // A page is complete only after all of its encoded output has been written.
            onPageProcessed?.(i + 1);
        }

        // Preserve unconditional index-based MHTML naming for legacy compatibility (AGENTS.md).
        const metadata = this.createMetadata(tab.mode, structure, (_, index) => `page-${index + 1}`);
        if (metadata) {
            // Keep the same metadata schema. JSON escapes protect Unicode, literal equals
            // signs and the script boundary through both the legacy codec and HTML.
            const json = JSON.stringify(metadata).replace(/[<=\x7f-\uffff]/g, character =>
                `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
            );
            await writeQP(`<script id="molv-manga-structure" type="application/json">${json}</script>\n`);
        }
        await writeQP('</body>\n</html>');
        await output.write(encoder.encode(finalizeQPEncode(qpState)));
    }

    private async exportArchive(
        tab: Tab,
        structure: ExportStructure,
        output: ExportWriter,
        requireComplete = false,
        onPageProcessed?: (pages: number) => void,
        signal?: AbortSignal
    ): Promise<void> {
        const assetNames = new Map<number, string>();
        // fflate's callback is synchronous. Drain every push before producing the next chunk;
        // an async callback/promise chain here would silently buffer the whole archive again.
        let pending: Uint8Array<ArrayBuffer>[] = [];
        let streamError: Error | undefined;
        let totalBytes = 0;
        let entryCount = 0;
        // fflate writes classic ZIP, not ZIP64. Fail before its 32/16-bit fields wrap around.
        const zip = new Zip((error, chunk) => {
            if (error) { streamError = error; return; }
            totalBytes += chunk.length;
            if (totalBytes >= ZIP_LIMITS.classic) {
                streamError = new Error('Export exceeds the classic ZIP size limit (4 GiB).');
            } else pending.push(chunk);
        });
        const drain = async () => {
            if (streamError) throw streamError;
            const chunks = pending;
            pending = [];
            for (const chunk of chunks) await output.write(chunk);
        };
        const add = (entry: ZipInputFile) => {
            if (++entryCount >= ZIP_LIMITS.classicEntries) throw new Error('Export exceeds the classic ZIP entry limit.');
            zip.add(entry);
        };

        try {
            for (let i = 0; i < structure.pages.length; i++) {
                signal?.throwIfAborted();
                const page = await this.readPage(structure.pages[i]);
                const source = this.getExportPageSource(page, i, requireComplete);
                if (!source) {
                    continue;
                }
                const { src, dataUrl } = source;
                const { extension } = await this.getPageImageFormat(src, dataUrl, page.name);
                const name = `${i + 1}.${extension}`;
                assetNames.set(structure.pages[i].id, name);
                // PNG/JPEG/WebP/GIF are already compressed. STORE avoids expensive main-thread
                // recompression and is supported by both the existing importer and CBZ readers.
                const entry = new ZipPassThrough(name);
                add(entry);
                for await (const chunk of this.imageChunks(page)) {
                    entry.push(chunk, false);
                    await drain();
                }
                entry.push(new Uint8Array(0), true);
                await drain();
                // The final drain commits the page before progress advances.
                onPageProcessed?.(i + 1);
            }
            const metadata = this.createMetadata(tab.mode, structure, page => assetNames.get(page.id));
            if (metadata) {
                const entry = new ZipDeflate('.molv/manga-structure.json');
                add(entry);
                const json = JSON.stringify(metadata);
                await this.writeUtf8Chunks(json, async chunk => {
                    entry.push(chunk, false);
                    await drain();
                });
                entry.push(new Uint8Array(0), true);
                await drain();
            }
            zip.end();
            await drain();
        } finally {
            zip.terminate();
            pending = [];
        }
    }

    private async getPageImageFormat(
        src: Blob | string,
        dataUrl: RegExpExecArray | null,
        name?: string
    ): Promise<ImageFormat> {
        const type = src instanceof Blob ? src.type : dataUrl![1];
        const mime = type.split(';', 1)[0].trim().toLowerCase();
        const declaredImageMime = /^image\/[a-z0-9][a-z0-9.+-]*$/.test(mime) ? mime : undefined;

        let prefix: Uint8Array;
        if (src instanceof Blob) {
            prefix = new Uint8Array(await src.slice(0, 12).arrayBuffer());
        } else {
            const start = dataUrl![0].length;
            const text = src.slice(start, start + 48).replace(/\s/g, '');
            prefix = decodeBase64Chunk(text, createBase64DecodeState()).output;
        }

        const format = detectImageFormat(prefix) ?? imageFormatFromMime(mime);
        // Keep the established .jpeg name for correctly typed mobile JPEG pages.
        if (dataUrl && mime === 'image/jpeg' && format?.mimeType === mime) {
            return { ...format, extension: 'jpeg' };
        }
        if (format) return format;
        if (!declaredImageMime && name) {
            const namedFormat = imageFormatFromFilename(name);
            if (namedFormat) return namedFormat;
        }

        const mobileExtension = /^image\/([a-z0-9+]+)$/.exec(mime)?.[1];
        return {
            mimeType: declaredImageMime ?? 'image/png',
            extension: dataUrl ? mobileExtension ?? 'jpeg' : 'png'
        };
    }

    private async *imageChunks(page: Page): AsyncGenerator<Uint8Array<ArrayBuffer>> {
        if (page.src instanceof Blob) {
            for (let offset = 0; offset < page.src.size; offset += EXPORT_CHUNK_BYTES) {
                yield new Uint8Array(await page.src.slice(offset, offset + EXPORT_CHUNK_BYTES).arrayBuffer());
            }
        } else if (isIOS && typeof page.src === 'string') {
            const header = DATA_URL_HEADER.exec(page.src)!;
            let state = createBase64DecodeState();
            for (let offset = header[0].length; offset < page.src.length; offset += EXPORT_CHUNK_BYTES) {
                const text = page.src.slice(offset, offset + EXPORT_CHUNK_BYTES).replace(/\s/g, '');
                // fetch(dataURL) buffered both the complete string and decoded image on Safari.
                if (/[^A-Za-z0-9+/=]/.test(text)) throw new Error('Invalid base64 page source.');
                const result = decodeBase64Chunk(text, state);
                state = result.state;
                yield new Uint8Array(result.output);
            }
            // fetch also accepted unpadded base64. Preserve that compatibility.
            if (state.pending.length === 1) throw new Error('Invalid base64 page source.');
            if (state.pending.length) {
                yield new Uint8Array(decodeBase64Chunk('='.repeat(4 - state.pending.length), state).output);
            }
        }
    }

    private async readPage(reference: ExportPage): Promise<Page> {
        const page = await this.pagesRepo.get(reference.id);
        if (!page) throw new Error(`Page ${reference.id} was removed during export.`);
        return page;
    }

    private async getExportStructure(tab: Tab): Promise<ExportStructure> {
        if (!tab.id) return { pages: [], chapters: [] };
        if (tab.mode === ViewMod.Single) {
            return { pages: (await this.pagesRepo.getOrderedIds(tab.id)).map(id => ({ id })), chapters: [] };
        }
        const chapters = await this.chaptersRepo.getAll(tab.id);
        const pages: ExportPage[] = [];
        for (const chapter of chapters) {
            for (const id of await this.pagesRepo.getOrderedIds(tab.id, chapter)) {
                pages.push({ id, chapterId: chapter.id });
            }
        }
        return { pages, chapters };
    }

    private createMetadata(
        mode: Tab['mode'], structure: ExportStructure,
        getAsset: (page: ExportPage, index: number) => string | undefined
    ): MangaStructureMetadata | undefined {
        if (mode !== ViewMod.Chapters) return undefined;
        const assets = structure.pages.map(getAsset);
        if (assets.some(asset => !asset)) return undefined;
        const base = { marker: MANGA_STRUCTURE_METADATA_MARKER, version: MANGA_STRUCTURE_METADATA_VERSION } as const;
        // Linear grouping instead of filter/indexOf for every page of every chapter.
        const byChapter = new Map<number | undefined, { asset: string }[]>();
        structure.pages.forEach((page, index) => {
            let group = byChapter.get(page.chapterId);
            if (!group) { group = []; byChapter.set(page.chapterId, group); }
            group.push({ asset: assets[index]! });
        });
        return { ...base, mode: ViewMod.Chapters, chapters: structure.chapters.map(chapter => ({
            title: chapter.title, pages: byChapter.get(chapter.id) ?? []
        })) };
    }
}
