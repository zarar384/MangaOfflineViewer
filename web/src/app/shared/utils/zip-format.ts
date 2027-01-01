export const ZIP_SIGNATURES = {
  local: 0x04034b50,
  central: 0x02014b50,
  dataDescriptor: 0x08074b50,
  end: 0x06054b50,
  zip64End: 0x06064b50,
  zip64Locator: 0x07064b50
} as const;

export const ZIP_SIZES = {
  localHeader: 30,
  centralHeader: 46,
  end: 22,
  zip64End: 56,
  zip64Locator: 20
} as const;

export const ZIP_LIMITS = {
  classic: 0xffffffff,
  classicEntries: 0xffff,
  maxComment: 0xffff
} as const;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

/** Updates a running CRC32 without finalizing it. */
export function updateCrc(crc: number, chunk: Uint8Array): number {
  for (let i = 0; i < chunk.length; i++) crc = CRC_TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

export function writeZipUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

export function writeZipUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

export function writeZipUint64(view: DataView, offset: number, value: bigint): void {
  view.setBigUint64(offset, value, true);
}
