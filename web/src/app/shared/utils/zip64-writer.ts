import type { ExportWriter } from './export-writer';
import {
  ZIP_LIMITS,
  ZIP_SIGNATURES,
  ZIP_SIZES,
  updateCrc,
  writeZipUint16,
  writeZipUint32,
  writeZipUint64
} from './zip-format';

type ZipEntryRecord = {
  name: Uint8Array<ArrayBuffer>;
  crc32: number;
  size: bigint;
  localOffset: bigint;
  dosTime: number;
  dosDate: number;
};

type WriterState = 'open' | 'writing' | 'finishing' | 'finished' | 'failed';

/** Streams STORED entries into a ZIP64 archive without buffering file contents. */
export class Zip64Writer {
  private state: WriterState = 'open';
  private offset = 0n;
  private entries: ZipEntryRecord[] = [];

  constructor(private readonly output: ExportWriter) { }

  async addFile<T>(name: string, writeContent: (entry: ExportWriter) => Promise<T>): Promise<T> {
    this.assertOpen('add an entry');
    this.state = 'writing';

    try {
      const encodedName = this.encodeName(name);
      const localOffset = this.offset;
      const { dosDate, dosTime } = this.dosTimestamp();
      await this.write(this.createLocalHeader(encodedName, dosTime, dosDate));

      let crc = 0xffffffff;
      let size = 0n;
      let writable = true;
      let pendingWrite: Promise<void> | null = null;
      let writeFailure: Error | null = null;
      const entry: ExportWriter = {
        write: chunk => {
          if (!writable || this.state !== 'writing') throw new Error('ZIP entry is no longer writable.');
          if (pendingWrite) throw new Error('ZIP entry chunks must be written sequentially.');
          if (!chunk.length) return Promise.resolve();
          // Update the CRC while writing to avoid reading the file twice.
          crc = updateCrc(crc, chunk);
          size += BigInt(chunk.length);
          const currentWrite = this.write(chunk);
          pendingWrite = currentWrite;
          // Observe failures even when the producer did not await this write.
          void currentWrite.then(() => {
            if (pendingWrite === currentWrite) pendingWrite = null;
          }, error => {
            writeFailure = error instanceof Error ? error : new Error(String(error));
            if (pendingWrite === currentWrite) pendingWrite = null;
          });
          // Wait for the current chunk to reach the output before requesting more data.
          return currentWrite;
        }
      };
      let result: T;
      try {
        result = await writeContent(entry);
      } finally {
        writable = false;
        // Wait for the active write before propagating the error.
        // Otherwise abort() can close the file while the worker is still writing.
        if (pendingWrite) {
          try {
            await pendingWrite;
          } catch {
            // The write rejection is retained in writeFailure below.
          }
        }
      }
      if (writeFailure) throw writeFailure;

      const crc32 = (crc ^ 0xffffffff) >>> 0;
      // File size and CRC are not known when the local header is written.
      // The descriptor supplies both after the final content chunk.
      await this.write(this.createDataDescriptor(crc32, size));
      this.entries.push({
        name: encodedName,
        crc32,
        size,
        localOffset,
        dosTime,
        dosDate
      });
      this.state = 'open';
      return result;
    } catch (error) {
      this.state = 'failed';
      throw error;
    }
  }

  async finish(): Promise<void> {
    this.assertOpen('finish the archive');
    this.state = 'finishing';

    try {
      const directoryOffset = this.offset;
      // Only entry metadata is retained until the directory can be written at
      // the end, where readers locate all files in one bounded index.
      for (const entry of this.entries) {
        await this.write(this.createCentralHeader(entry));
      }
      const directorySize = this.offset - directoryOffset;
      const entryCount = BigInt(this.entries.length);
      const zip64Offset = this.offset;
      await this.write(this.createZip64End(directorySize, directoryOffset, entryCount));
      await this.write(this.createZip64Locator(zip64Offset));
      await this.write(this.createEnd(directorySize, directoryOffset, entryCount));
      this.state = 'finished';
    } catch (error) {
      this.state = 'failed';
      throw error;
    }
  }

  private async write(chunk: Uint8Array<ArrayBuffer>): Promise<void> {
    if (this.offset + BigInt(chunk.length) > 0xffffffffffffffffn) {
      throw new Error('ZIP64 archive exceeds the 64-bit size limit.');
    }
    await this.output.write(chunk);
    this.offset += BigInt(chunk.length);
  }

  private createLocalHeader(name: Uint8Array<ArrayBuffer>, dosTime: number, dosDate: number): Uint8Array<ArrayBuffer> {
    const header = new Uint8Array(ZIP_SIZES.localHeader + 20 + name.length);
    const view = new DataView(header.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.local);
    writeZipUint16(view, 4, 45);
    writeZipUint16(view, 6, 0x0808);
    writeZipUint16(view, 8, 0);
    writeZipUint16(view, 10, dosTime);
    writeZipUint16(view, 12, dosDate);
    writeZipUint32(view, 14, 0);
    writeZipUint32(view, 18, ZIP_LIMITS.classic);
    writeZipUint32(view, 22, ZIP_LIMITS.classic);
    writeZipUint16(view, 26, name.length);
    writeZipUint16(view, 28, 20);
    header.set(name, 30);
    // ZIP64 extra fields carry the 64-bit placeholders used with a descriptor.
    const extra = 30 + name.length;
    writeZipUint16(view, extra, 1);
    writeZipUint16(view, extra + 2, 16);
    writeZipUint64(view, extra + 4, 0n);
    writeZipUint64(view, extra + 12, 0n);
    return header;
  }

  private createDataDescriptor(crc32: number, size: bigint): Uint8Array<ArrayBuffer> {
    const descriptor = new Uint8Array(24);
    const view = new DataView(descriptor.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.dataDescriptor);
    writeZipUint32(view, 4, crc32);
    writeZipUint64(view, 8, size);
    writeZipUint64(view, 16, size);
    return descriptor;
  }

  private createCentralHeader(entry: ZipEntryRecord): Uint8Array<ArrayBuffer> {
    const header = new Uint8Array(ZIP_SIZES.centralHeader + 28 + entry.name.length);
    const view = new DataView(header.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.central);
    writeZipUint16(view, 4, 45);
    writeZipUint16(view, 6, 45);
    writeZipUint16(view, 8, 0x0808);
    writeZipUint16(view, 10, 0);
    writeZipUint16(view, 12, entry.dosTime);
    writeZipUint16(view, 14, entry.dosDate);
    writeZipUint32(view, 16, entry.crc32);
    writeZipUint32(view, 20, ZIP_LIMITS.classic);
    writeZipUint32(view, 24, ZIP_LIMITS.classic);
    writeZipUint16(view, 28, entry.name.length);
    writeZipUint16(view, 30, 28);
    writeZipUint16(view, 32, 0);
    writeZipUint16(view, 34, 0);
    writeZipUint16(view, 36, 0);
    writeZipUint32(view, 38, 0);
    writeZipUint32(view, 42, ZIP_LIMITS.classic);
    header.set(entry.name, 46);
    // The central record stores exact 64-bit sizes and offsets for every entry.
    const extra = 46 + entry.name.length;
    writeZipUint16(view, extra, 1);
    writeZipUint16(view, extra + 2, 24);
    writeZipUint64(view, extra + 4, entry.size);
    writeZipUint64(view, extra + 12, entry.size);
    writeZipUint64(view, extra + 20, entry.localOffset);
    return header;
  }

  private createZip64End(directorySize: bigint, directoryOffset: bigint, entryCount: bigint): Uint8Array<ArrayBuffer> {
    const record = new Uint8Array(ZIP_SIZES.zip64End);
    const view = new DataView(record.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.zip64End);
    writeZipUint64(view, 4, 44n);
    writeZipUint16(view, 12, 45);
    writeZipUint16(view, 14, 45);
    writeZipUint32(view, 16, 0);
    writeZipUint32(view, 20, 0);
    writeZipUint64(view, 24, entryCount);
    writeZipUint64(view, 32, entryCount);
    writeZipUint64(view, 40, directorySize);
    writeZipUint64(view, 48, directoryOffset);
    return record;
  }

  private createZip64Locator(zip64Offset: bigint): Uint8Array<ArrayBuffer> {
    const locator = new Uint8Array(ZIP_SIZES.zip64Locator);
    const view = new DataView(locator.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.zip64Locator);
    writeZipUint32(view, 4, 0);
    writeZipUint64(view, 8, zip64Offset);
    writeZipUint32(view, 16, 1);
    return locator;
  }

  private createEnd(directorySize: bigint, directoryOffset: bigint, entryCount: bigint): Uint8Array<ArrayBuffer> {
    const end = new Uint8Array(ZIP_SIZES.end);
    const view = new DataView(end.buffer);
    writeZipUint32(view, 0, ZIP_SIGNATURES.end);
    writeZipUint16(view, 4, 0);
    writeZipUint16(view, 6, 0);
    writeZipUint16(view, 8, Math.min(Number(entryCount), ZIP_LIMITS.classicEntries));
    writeZipUint16(view, 10, Math.min(Number(entryCount), ZIP_LIMITS.classicEntries));
    writeZipUint32(view, 12, Number(directorySize > BigInt(ZIP_LIMITS.classic) ? ZIP_LIMITS.classic : directorySize));
    writeZipUint32(view, 16, Number(directoryOffset > BigInt(ZIP_LIMITS.classic) ? ZIP_LIMITS.classic : directoryOffset));
    writeZipUint16(view, 20, 0);
    return end;
  }

  private encodeName(name: string): Uint8Array<ArrayBuffer> {
    const encoded = new TextEncoder().encode(name);
    if (encoded.length > 0xffff) throw new Error('ZIP entry name exceeds the 16-bit length limit.');
    return encoded;
  }

  private dosTimestamp(): { dosTime: number; dosDate: number } {
    const date = new Date();
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    return {
      dosTime: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
      dosDate: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
    };
  }

  private assertOpen(action: string): void {
    if (this.state === 'open') return;
    if (this.state === 'finished') throw new Error('ZIP archive is already finished.');
    if (this.state === 'failed') throw new Error('ZIP archive writing has failed.');
    throw new Error(`Cannot ${action} while ZIP writing is in progress.`);
  }
}
