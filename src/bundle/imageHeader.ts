/** Pixel size read from a raster image's header, without decoding the image. */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

const be16 = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const be32 = (b: Uint8Array, i: number): number => (be16(b, i) * 0x10000 + be16(b, i + 2)) >>> 0;
const le16 = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const le24 = (b: Uint8Array, i: number): number => le16(b, i) | ((b[i + 2] ?? 0) << 16);
const ascii = (b: Uint8Array, i: number, length: number): string => String.fromCharCode(...b.subarray(i, i + length));

/** JPEG start-of-frame markers (baseline, progressive, lossless, arithmetic); C4, C8 and CC are not frames. */
const JPEG_SOF: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * The pixel size of a PNG, JPEG or WebP, or `undefined` if the header can't be read. Used to refuse
 * images whose decoded size could exhaust a browser's memory (decompression bombs).
 */
export function pixelSize(bytes: Uint8Array, contentType: string): PixelSize | undefined {
  switch (contentType) {
    case 'image/png':
      return bytes.length >= 24 && ascii(bytes, 12, 4) === 'IHDR' ? { width: be32(bytes, 16), height: be32(bytes, 20) } : undefined;
    case 'image/jpeg':
      return jpegSize(bytes);
    case 'image/webp':
      return webpSize(bytes);
    default:
      return undefined;
  }
}

function jpegSize(bytes: Uint8Array): PixelSize | undefined {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return undefined;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      return undefined;
    }
    const length = be16(bytes, offset + 2);
    if (JPEG_SOF.has(marker)) {
      return offset + 9 <= bytes.length ? { width: be16(bytes, offset + 7), height: be16(bytes, offset + 5) } : undefined;
    }
    if (length < 2) {
      return undefined;
    }
    offset += 2 + length;
  }
  return undefined;
}

function webpSize(bytes: Uint8Array): PixelSize | undefined {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
    return undefined;
  }
  switch (ascii(bytes, 12, 4)) {
    case 'VP8 ':
      return bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a
        ? { width: le16(bytes, 26) & 0x3fff, height: le16(bytes, 28) & 0x3fff }
        : undefined;
    case 'VP8L': {
      if (bytes[20] !== 0x2f) {
        return undefined;
      }
      const bits = ((bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24)) >>> 0;
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      return { width: le24(bytes, 24) + 1, height: le24(bytes, 27) + 1 };
    default:
      return undefined;
  }
}
