import fs from "node:fs";
import zlib from "node:zlib";

export interface ZipEntryMeta {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

export interface ZipArchive {
  readonly entries: ReadonlyMap<string, ZipEntryMeta>;
  readonly readEntry: (name: string) => Buffer | null;
  readonly close: () => void;
}

export interface ZipWriteEntry {
  readonly name: string;
  readonly data: Buffer | Uint8Array;
  readonly mtime?: Date;
}

const EOCD_SIGNATURE = 0x06_05_4b_50;
const CD_SIGNATURE = 0x02_01_4b_50;
const LOCAL_HEADER_SIGNATURE = 0x04_03_4b_50;
const UTF8_FLAG = 0x08_00;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let i = 0; i < 256; i++) {
    let crc = i;

    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) === 1 ? 0xed_b8_83_20 ^ (crc >>> 1) : crc >>> 1;
    }

    table[i] = crc >>> 0;
  }

  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;

  for (const byte of data) {
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }

  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function toDosTimeDate(date: Date) {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;

  return { dosTime, dosDate };
}

/**
 * Opens a ZIP file and parses its central directory without decompressing any
 * entries until `readEntry` is called. Caller must call `close()`.
 */
export function openZip(filePath: string): ZipArchive | null {
  const fd = fs.openSync(filePath, "r");

  try {
    const fileSize = fs.fstatSync(fd).size;

    if (fileSize < 22) {
      fs.closeSync(fd);

      return null;
    }

    const tailLen = Math.min(fileSize, 65_557);
    const tail = Buffer.allocUnsafe(tailLen);
    fs.readSync(fd, tail, 0, tailLen, fileSize - tailLen);

    let eocdOffset = -1;

    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset === -1) {
      fs.closeSync(fd);

      return null;
    }

    const cdSize = tail.readUInt32LE(eocdOffset + 12);
    const cdOffset = tail.readUInt32LE(eocdOffset + 16);

    if (cdOffset + cdSize > fileSize) {
      fs.closeSync(fd);

      return null;
    }

    const cd = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);

    const entries = new Map<string, ZipEntryMeta>();
    let pos = 0;

    while (pos + 46 <= cdSize) {
      if (cd.readUInt32LE(pos) !== CD_SIGNATURE) {
        break;
      }

      const method = cd.readUInt16LE(pos + 10);
      const compressedSize = cd.readUInt32LE(pos + 20);
      const uncompressedSize = cd.readUInt32LE(pos + 24);
      const nameLen = cd.readUInt16LE(pos + 28);
      const extraLen = cd.readUInt16LE(pos + 30);
      const commentLen = cd.readUInt16LE(pos + 32);
      const localHeaderOffset = cd.readUInt32LE(pos + 42);
      const name = cd.toString("utf8", pos + 46, pos + 46 + nameLen);

      entries.set(name, {
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
      pos += 46 + nameLen + extraLen + commentLen;
    }

    const readEntry = (name: string): Buffer | null => {
      const entry = entries.get(name);

      if (!entry) {
        return null;
      }

      const localHeader = Buffer.allocUnsafe(30);
      fs.readSync(fd, localHeader, 0, 30, entry.localHeaderOffset);

      if (localHeader.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE) {
        return null;
      }

      const fileNameLen = localHeader.readUInt16LE(26);
      const extraFieldLen = localHeader.readUInt16LE(28);
      const dataStart =
        entry.localHeaderOffset + 30 + fileNameLen + extraFieldLen;
      const compressed = Buffer.allocUnsafe(entry.compressedSize);
      fs.readSync(fd, compressed, 0, entry.compressedSize, dataStart);

      if (entry.method === 0) {
        return compressed;
      }

      if (entry.method === 8) {
        return zlib.inflateRawSync(compressed);
      }

      return null;
    };

    return {
      entries,
      readEntry,
      close: () => {
        fs.closeSync(fd);
      },
    };
  } catch {
    fs.closeSync(fd);

    return null;
  }
}

const INCOMPRESSIBLE_EXTS = new Set([
  ".avif",
  ".gif",
  ".gz",
  ".jpeg",
  ".jpg",
  ".mp4",
  ".png",
  ".webp",
  ".zip",
]);

function shouldAttemptDeflate(name: string, length: number): boolean {
  if (length === 0) {
    return false;
  }

  const dot = name.lastIndexOf(".");

  if (dot !== -1) {
    const ext = name.slice(dot).toLowerCase();

    if (INCOMPRESSIBLE_EXTS.has(ext)) {
      return false;
    }
  }

  return true;
}

/**
 * Creates a standard ZIP archive buffer in memory using Deflate for text and
 * Store for already-compressed image formats.
 */
export function createZip(entries: ReadonlyArray<ZipWriteEntry>): Buffer {
  const localParts: Array<Buffer> = [];
  const centralParts: Array<Buffer> = [];
  let offset = 0;

  for (const entry of entries) {
    const raw = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data);
    const nameBytes = Buffer.from(entry.name, "utf8");
    const checksum = crc32(raw);
    const { dosTime, dosDate } = toDosTimeDate(
      entry.mtime ?? new Date("2025-05-27T00:00:00Z"),
    );

    const tryDeflate = shouldAttemptDeflate(entry.name, raw.length);
    const deflated = tryDeflate ? zlib.deflateRawSync(raw) : raw;
    const useDeflate = tryDeflate && deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const body = useDeflate ? deflated : raw;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(UTF8_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBytes, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CD_SIGNATURE, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDir, eocd]);
}
