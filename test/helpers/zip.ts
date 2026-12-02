import { deflateSync } from 'fflate';
import { crc32 } from '../../src/bundle/zip.js';

/** One entry for `writeZip`; the optional fields let tests forge broken or hostile archives. */
export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array | string;
  readonly deflate?: boolean;
  readonly flags?: number;
  /** Host OS in "version made by" (3 = Unix). */
  readonly os?: number;
  readonly externalAttrs?: number;
  /** Uncompressed size written to the headers, instead of the real one. */
  readonly declaredSize?: number;
  readonly crc?: number;
  /** A different name in the local header than in the central directory. */
  readonly localName?: string;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A minimal ZIP writer with full control over every header field. */
export function writeZip(files: readonly ZipFile[], options: { readonly prefix?: Uint8Array; readonly entryCount?: number } = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = options.prefix?.length ?? 0;
  if (options.prefix !== undefined) {
    chunks.push(options.prefix);
  }
  for (const file of files) {
    const raw = typeof file.data === 'string' ? encode(file.data) : file.data;
    const body = file.deflate === true ? deflateSync(raw) : raw;
    const name = encode(file.name);
    const localName = encode(file.localName ?? file.name);
    const method = file.deflate === true ? 8 : 0;
    const crc = file.crc ?? crc32(raw);
    const size = file.declaredSize ?? raw.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, file.flags ?? 0, true);
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, size, true);
    local.setUint16(26, localName.length, true);
    chunks.push(new Uint8Array(local.buffer), localName, body);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, ((file.os ?? 0) << 8) | 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, file.flags ?? 0, true);
    entry.setUint16(10, method, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, body.length, true);
    entry.setUint32(24, size, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(38, file.externalAttrs ?? 0, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + localName.length + body.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  const count = options.entryCount ?? files.length;
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, chunk) => sum + chunk.length, 0));
  let position = 0;
  for (const chunk of all) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

/** A PNG header (signature + IHDR) declaring the given size; enough for type and size checks. */
export function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

/** A WebP (VP8X) header declaring the given canvas size. */
export function webpHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set(encode('RIFF'), 0);
  new DataView(bytes.buffer).setUint32(4, 22, true);
  bytes.set(encode('WEBPVP8X'), 8);
  new DataView(bytes.buffer).setUint32(16, 10, true);
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24);
  return bytes;
}

/** A JPEG with just SOI and a baseline SOF0 segment declaring the given size. */
export function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0, 0xff, 0xd9]);
}
