import { readFile } from 'node:fs/promises';
import { expect, test } from '../app';
import { openArchiveReader } from '../../src/app/shared/utils/zip-random-access';
import {
  LIBRARY_BACKUP_METADATA_MARKER,
  LIBRARY_BACKUP_METADATA_VERSION,
  type LibraryBackupMetadata
} from '../../src/app/shared/models/library-backup-metadata';
import { FILE_FORMAT_OPTIONS, FileFormat } from '../../src/app/shared/enums/file-format';
import {
  MANGA_STRUCTURE_METADATA_MARKER,
  MANGA_STRUCTURE_METADATA_VERSION,
  type ChaptersMangaStructureMetadata
} from '../../src/app/shared/models/manga-structure-metadata';
import { ViewMod } from '../../src/app/shared/enums/viewmod.enum';
import { seedBackupLibrary, selectButton } from './library';

const formats = FILE_FORMAT_OPTIONS.filter(({ value }) =>
  value === FileFormat.ZIP || value === FileFormat.CBZ
);

for (const { value: format, label } of formats) {
  test(`Export selected library manga as ${label}`, async ({ page }) => {
    const expectedPages = await seedBackupLibrary(page);
    await page.evaluate(() => {
      // Exercise the regular download fallback instead of the native file picker.
      Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    });

    await page.locator(selectButton).click();
    for (const name of ['Single Backup', 'Chapter Backup']) {
      await page.locator('.card').filter({ hasText: name }).getByRole('checkbox').click();
    }

    const saveButton = page.locator('.pagination-actions').getByRole('button', { name: 'Save ZIP' });
    await saveButton.click();
    const dialog = page.locator('.window');
    await dialog.getByRole('combobox', { name: 'Format of files inside the archive' })
      .selectOption({ label });

    const downloadEvent = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save ZIP', exact: true }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe('MangaOfflineViewer_backup.zip');
    expect(await download.failure()).toBeNull();
    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();

    const archive = await openArchiveReader(new File(
      [await readFile(downloadPath!)],
      download.suggestedFilename()
    ));
    expect(archive.names).toEqual([
      `Single_Backup.${format}`,
      `Chapter_Backup.${format}`,
      '.molv/library.json'
    ]);

    const manifest = JSON.parse(
      new TextDecoder().decode(await archive.read('.molv/library.json'))
    ) as LibraryBackupMetadata;
    expect(manifest.marker).toBe(LIBRARY_BACKUP_METADATA_MARKER);
    expect(manifest.version).toBe(LIBRARY_BACKUP_METADATA_VERSION);
    expect(manifest.format).toBe(format);
    expect(manifest.mangas).toHaveLength(2);
    expect(manifest.mangas.map(manga => manga.name)).toEqual(['Single Backup', 'Chapter Backup']);
    expect(manifest.mangas.map(manga => manga.file)).toEqual(archive.names.slice(0, 2));
    expect(manifest.mangas.some(manga => manga.name === 'Unselected Backup')).toBe(false);

    const singleReader = await openArchiveReader(new File(
      [await archive.read(`Single_Backup.${format}`)],
      `Single_Backup.${format}`
    ));
    expect(singleReader.names).toEqual(['1.png', '2.png']);
    // Byte comparison proves the exported entries contain the seeded canvas output.
    expect([...await singleReader.read('1.png')]).toEqual([...Buffer.from(expectedPages[102], 'base64')]);
    expect([...await singleReader.read('2.png')]).toEqual([...Buffer.from(expectedPages[101], 'base64')]);
    expect(manifest.mangas[0].mode).toBe(ViewMod.Single);

    const chaptersReader = await openArchiveReader(new File(
      [await archive.read(`Chapter_Backup.${format}`)],
      `Chapter_Backup.${format}`
    ));
    expect(chaptersReader.names).toEqual([
      '1.png',
      '2.png',
      '3.png',
      '4.png',
      '.molv/manga-structure.json'
    ]);
    expect([...await chaptersReader.read('1.png')]).toEqual([...Buffer.from(expectedPages[204], 'base64')]);
    expect([...await chaptersReader.read('2.png')]).toEqual([...Buffer.from(expectedPages[203], 'base64')]);
    expect([...await chaptersReader.read('3.png')]).toEqual([...Buffer.from(expectedPages[202], 'base64')]);
    expect([...await chaptersReader.read('4.png')]).toEqual([...Buffer.from(expectedPages[201], 'base64')]);

    const structure = JSON.parse(
      new TextDecoder().decode(await chaptersReader.read('.molv/manga-structure.json'))
    ) as ChaptersMangaStructureMetadata;
    expect(structure.marker).toBe(MANGA_STRUCTURE_METADATA_MARKER);
    expect(structure.version).toBe(MANGA_STRUCTURE_METADATA_VERSION);
    expect(structure.mode).toBe(ViewMod.Chapters);
    expect(structure.chapters).toEqual([
      { title: 'Opening', pages: [{ asset: '1.png' }, { asset: '2.png' }] },
      { title: 'Finale', pages: [{ asset: '3.png' }, { asset: '4.png' }] }
    ]);
    expect(manifest.mangas[1].mode).toBe(ViewMod.Chapters);

    await expect(dialog).toBeHidden();
    await expect(page.locator('.selection-mode')).toBeVisible();
    await expect(page.locator('.selection-count strong')).toHaveText('2');
    await expect(saveButton).toBeFocused();
  });
}
