import { Inflate } from 'fflate';

/** Why an archive was refused; turned into an `invalid-bundle` diagnostic by the caller. */
export class ZipError extends Error {}

export interface ZipLimits {
  /** Size of the archive itself. */
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
  /** Uncompressed size allowed for an entry, by name. Entries not listed are refused. */
  readonly maxEntryBytes: (name: string) => number | undefined;
}

export interface ZipEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
}

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_MASKED_HEADERS = 0x2000;
const FLAG_DATA_DESCRIPTOR = 0x0008;
/** A data descriptor after an entry's data: optional signature, CRC and two 32-bit sizes. */
const MAX_DATA_DESCRIPTOR = 16;
/** Unix file type bits in the high 16 bits of the external attributes. */
const UNIX_TYPE_MASK = 0o170000;
const UNIX_REGULAR = 0o100000;
const DOS_DIRECTORY = 0x10;
/** Feeding the inflater this many bytes at a time bounds the output of one step (DEFLATE expands at most ~1032:1). */
const INFLATE_CHUNK = 256;

class Reader {
  private readonly view: DataView;

  public constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public u16(offset: number): number {
    this.need(offset, 2);
    return this.view.getUint16(offset, true);
  }

  public u32(offset: number): number {
    this.need(offset, 4);
    return this.view.getUint32(offset, true);
  }

  public slice(offset: number, length: number): Uint8Array {
    this.need(offset, length);
    return this.bytes.subarray(offset, offset + length);
  }

  private need(offset: number, length: number): void {
    if (offset < 0 || length < 0 || offset + length > this.bytes.length) {
      throw new ZipError('The archive is truncated or its offsets point outside it.');
    }
  }
}

interface CentralEntry {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

/**
 * Reads a ZIP archive entirely in memory: nothing is ever written to disk. Only plain files with
 * allowed names are accepted; directories, symlinks, encryption, ZIP64, multi-disk archives,
 * duplicate names and any compression other than stored or DEFLATE are refused. Sizes are enforced
 * on the bytes actually inflated, and every entry's size and CRC-32 must match its headers.
 */
export function readZip(archive: Uint8Array, limits: ZipLimits): readonly ZipEntry[] {
  if (archive.length > limits.maxArchiveBytes) {
    throw new ZipError(`The bundle is larger than ${limits.maxArchiveBytes} bytes.`);
  }
  const reader = new Reader(archive);
  const eocd = findEndOfCentralDirectory(reader, archive.length);
  if (reader.u16(eocd + 4) !== 0 || reader.u16(eocd + 6) !== 0) {
    throw new ZipError('Multi-part archives are not supported.');
  }
  const count = reader.u16(eocd + 8);
  const centralSize = reader.u32(eocd + 12);
  const centralOffset = reader.u32(eocd + 16);
  if (count !== reader.u16(eocd + 10) || count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new ZipError('ZIP64 archives are not supported.');
  }
  if (eocd >= 20 && reader.u32(eocd - 20) === ZIP64_LOCATOR_SIGNATURE) {
    throw new ZipError('ZIP64 archives are not supported.');
  }
  if (count === 0 || count > limits.maxEntries) {
    throw new ZipError(`A bundle must have between 1 and ${limits.maxEntries} files.`);
  }
  if (centralOffset + centralSize !== eocd) {
    throw new ZipError('The central directory is not where the archive says it is.');
  }
  const entries = readCentralDirectory(reader, centralOffset, count, centralOffset + centralSize, limits);
  checkNoOverlap(reader, entries, centralOffset);
  return entries.map((entry) => ({ name: entry.name, bytes: extract(reader, entry, limits.maxEntryBytes(entry.name) ?? 0) }));
}

function findEndOfCentralDirectory(reader: Reader, length: number): number {
  const earliest = Math.max(0, length - EOCD_SIZE - MAX_COMMENT);
  for (let offset = length - EOCD_SIZE; offset >= earliest; offset -= 1) {
    if (reader.u32(offset) === EOCD_SIGNATURE && offset + EOCD_SIZE + reader.u16(offset + 20) === length) {
      return offset;
    }
  }
  throw new ZipError('Not a ZIP archive (no end of central directory record).');
}

function readCentralDirectory(reader: Reader, start: number, count: number, end: number, limits: ZipLimits): CentralEntry[] {
  const entries: CentralEntry[] = [];
  const names = new Set<string>();
  let offset = start;
  for (let index = 0; index < count; index += 1) {
    if (offset + CENTRAL_SIZE > end || reader.u32(offset) !== CENTRAL_SIGNATURE) {
      throw new ZipError('The central directory is damaged.');
    }
    const madeBy = reader.u16(offset + 4) >> 8;
    const flags = reader.u16(offset + 8);
    const method = reader.u16(offset + 10);
    const crc = reader.u32(offset + 16);
    const compressedSize = reader.u32(offset + 20);
    const size = reader.u32(offset + 24);
    const nameLength = reader.u16(offset + 28);
    const extraLength = reader.u16(offset + 30);
    const commentLength = reader.u16(offset + 32);
    const diskStart = reader.u16(offset + 34);
    const external = reader.u32(offset + 38);
    const localOffset = reader.u32(offset + 42);
    const name = asciiName(reader.slice(offset + CENTRAL_SIZE, nameLength));
    offset += CENTRAL_SIZE + nameLength + extraLength + commentLength;
    if (offset > end) {
      throw new ZipError('The central directory is damaged.');
    }
    const shown = JSON.stringify(name.slice(0, 64));
    if ((flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION | FLAG_MASKED_HEADERS)) !== 0) {
      throw new ZipError(`${shown} is encrypted.`);
    }
    if (method !== METHOD_STORED && method !== METHOD_DEFLATE) {
      throw new ZipError(`${shown} uses an unsupported compression method.`);
    }
    if (diskStart !== 0 || size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new ZipError('ZIP64 archives are not supported.');
    }
    const unixType = (external >>> 16) & UNIX_TYPE_MASK;
    if ((external & DOS_DIRECTORY) !== 0 || (madeBy === 3 && unixType !== 0 && unixType !== UNIX_REGULAR)) {
      throw new ZipError(`${shown} is not a plain file (directories and links are not allowed).`);
    }
    const maxBytes = limits.maxEntryBytes(name);
    if (maxBytes === undefined) {
      throw new ZipError(`${shown} is not an allowed file name in a theme bundle.`);
    }
    if (names.has(name.toLowerCase())) {
      throw new ZipError(`${shown} appears more than once.`);
    }
    names.add(name.toLowerCase());
    if (size > maxBytes) {
      throw new ZipError(`${shown} is larger than ${maxBytes} bytes.`);
    }
    if (method === METHOD_STORED && compressedSize !== size) {
      throw new ZipError(`${shown} has inconsistent sizes.`);
    }
    entries.push({ name, flags, method, crc, compressedSize, size, localOffset });
  }
  if (offset !== end) {
    throw new ZipError('The central directory has unexpected trailing data.');
  }
  return entries;
}

/** Names are checked against an allowlist later; anything outside printable ASCII is refused here. */
function asciiName(bytes: Uint8Array): string {
  let name = '';
  for (const byte of bytes) {
    if (byte < 0x20 || byte > 0x7e) {
      throw new ZipError('A file name contains characters that are not allowed.');
    }
    name += String.fromCharCode(byte);
  }
  return name;
}

/**
 * Entries must fill the archive from its first byte up to the central directory, in order, with no
 * overlap and no hidden data between them (only a data descriptor may follow an entry that declares one).
 * Prepended data (self-extracting or polyglot files) is refused.
 */
function checkNoOverlap(reader: Reader, entries: readonly CentralEntry[], centralOffset: number): void {
  const ranges = entries.map((entry) => ({
    start: entry.localOffset,
    end: dataStart(reader, entry) + entry.compressedSize,
    slack: (entry.flags & FLAG_DATA_DESCRIPTOR) !== 0 ? MAX_DATA_DESCRIPTOR : 0,
  }));
  ranges.sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  let slack = 0;
  for (const range of ranges) {
    if (range.start < previousEnd || range.start > previousEnd + slack) {
      throw new ZipError('Archive entries overlap, or there is hidden data between them.');
    }
    previousEnd = range.end;
    slack = range.slack;
  }
  if (centralOffset < previousEnd || centralOffset > previousEnd + slack) {
    throw new ZipError('Archive entries overlap the central directory, or there is hidden data before it.');
  }
}

/** Checks the local header against the central directory and returns where the data starts. */
function dataStart(reader: Reader, entry: CentralEntry): number {
  const offset = entry.localOffset;
  if (reader.u32(offset) !== LOCAL_SIGNATURE) {
    throw new ZipError('A local file header is missing.');
  }
  const flags = reader.u16(offset + 6);
  const method = reader.u16(offset + 8);
  const nameLength = reader.u16(offset + 26);
  const extraLength = reader.u16(offset + 28);
  const name = asciiName(reader.slice(offset + LOCAL_SIZE, nameLength));
  if (name !== entry.name || method !== entry.method || (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) !== 0) {
    throw new ZipError('A local file header does not match the central directory.');
  }
  return offset + LOCAL_SIZE + nameLength + extraLength;
}

function extract(reader: Reader, entry: CentralEntry, maxBytes: number): Uint8Array {
  const data = reader.slice(dataStart(reader, entry), entry.compressedSize);
  const limit = Math.min(maxBytes, entry.size);
  const shown = JSON.stringify(entry.name);
  let output: Uint8Array;
  if (entry.method === METHOD_STORED) {
    output = data.slice();
  } else {
    output = new Uint8Array(limit);
    const state = { written: 0, done: false };
    const inflater = new Inflate((chunk, final) => {
      if (state.written + chunk.length > limit) {
        throw new ZipError(`${shown} inflates to more than its declared size.`);
      }
      output.set(chunk, state.written);
      state.written += chunk.length;
      state.done ||= final;
    });
    try {
      for (let position = 0; position < data.length; position += INFLATE_CHUNK) {
        const end = Math.min(position + INFLATE_CHUNK, data.length);
        inflater.push(data.subarray(position, end), end === data.length);
      }
      if (data.length === 0) {
        inflater.push(new Uint8Array(0), true);
      }
    } catch (error: unknown) {
      if (error instanceof ZipError) {
        throw error;
      }
      throw new ZipError(`${shown} is not valid compressed data.`);
    }
    if (!state.done || state.written !== entry.size) {
      throw new ZipError(`${shown} does not match its declared size.`);
    }
  }
  if (output.length !== entry.size || crc32(output) !== entry.crc) {
    throw new ZipError(`${shown} is damaged (size or checksum mismatch).`);
  }
  return output;
}

let crcTable: Uint32Array | undefined;

export function crc32(bytes: Uint8Array): number {
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
