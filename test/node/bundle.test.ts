import fc from 'fast-check';
import { zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import oceanBackdrop from '../fixtures/ocean-backdrop.json' with { type: 'json' };
import { CheckedImage, readThemeBundle, type ThemeBundleResult } from '../../src/bundle.js';
import { createBackdropEngine } from '../helpers/backdrop.js';
import { jpegHeader, pngHeader, webpHeader, writeZip, type ZipFile } from '../helpers/zip.js';

const THEME = JSON.stringify(oceanBackdrop);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z" fill="#0af" opacity="0.2"/></svg>';
const MIB = 1024 * 1024;

function errorsOf(result: ThemeBundleResult): string {
  return result.errors.map((error) => `${error.code}: ${error.message}`).join('\n');
}

function expectRefused(files: readonly ZipFile[] | Uint8Array, pattern: RegExp, code = 'invalid-bundle'): void {
  const result = readThemeBundle(files instanceof Uint8Array ? files : writeZip(files));
  expect(result.ok).toBe(false);
  expect(result.errors[0]?.code).toBe(code);
  expect(errorsOf(result)).toMatch(pattern);
}

describe('readThemeBundle', () => {
  test('reads a valid bundle made by a standard zip tool, and the engine installs it', async () => {
    const archive = zipSync({ 'theme.json': new TextEncoder().encode(THEME), 'backdrop.svg': new TextEncoder().encode(SVG), 'icon.png': pngHeader(64, 64) });
    const bundle = readThemeBundle(archive);
    expect(errorsOf(bundle)).toBe('');
    if (!bundle.ok) {
      return;
    }
    expect(bundle.images.map((image) => [image.slot, image.contentType])).toEqual([
      ['backdrop', 'image/svg+xml'],
      ['icon', 'image/png'],
    ]);
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', bundle.theme, { images: bundle.images });
    expect(result.errors).toEqual([]);
    expect(result.ok && result.images.map((image) => [image.name, image.contentType, image.bytes.length])).toEqual([
      ['theme-ocean-backdrop', 'image/svg+xml', SVG.length],
      ['theme-ocean-icon', 'image/png', 33],
    ]);
  });

  test('per-mode images are read and installed under per-mode names', async () => {
    const theme = JSON.parse(THEME) as { modifiers: { mode: { contexts: { dark: { backdrop: Record<string, unknown> }[] } } } };
    const dark = theme.modifiers.mode.contexts.dark[0];
    if (dark !== undefined) {
      dark.backdrop.image = { $value: 'backdrop-dark' };
    }
    const bundle = readThemeBundle(
      writeZip([
        { name: 'theme.json', data: JSON.stringify(theme) },
        { name: 'backdrop.png', data: pngHeader(16, 16) },
        { name: 'backdrop-dark.webp', data: webpHeader(16, 16) },
        { name: 'icon.svg', data: SVG },
      ]),
    );
    expect(errorsOf(bundle)).toBe('');
    if (!bundle.ok) {
      return;
    }
    expect(bundle.images.map((image) => [image.file, image.slot, image.mode])).toEqual([
      ['backdrop', 'backdrop', null],
      ['backdrop-dark', 'backdrop', 'dark'],
      ['icon', 'icon', null],
    ]);
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', bundle.theme, { images: bundle.images });
    expect(result.errors).toEqual([]);
    expect(result.ok && result.images.map((image) => [image.name, image.mode])).toEqual([
      ['theme-ocean-backdrop', null],
      ['theme-ocean-backdrop-dark', 'dark'],
      ['theme-ocean-icon', null],
    ]);
    // The same bundle against a theme that has no dark backdrop: the extra image is unused.
    const plain = await engine.validate('ocean', THEME, { images: bundle.images });
    expect(plain.errors.map((error) => error.message)).toEqual(['The bundle has a "backdrop-dark" image, but no token of this theme uses it.']);
  });

  test('a bundle can hold a plain, a light and a dark image for each slot', () => {
    const files: ZipFile[] = [{ name: 'theme.json', data: THEME }];
    for (const stem of ['backdrop', 'backdrop-light', 'backdrop-dark', 'icon', 'icon-light', 'icon-dark']) {
      files.push({ name: `${stem}.png`, data: pngHeader(4, 4) });
    }
    const result = readThemeBundle(writeZip(files));
    expect(errorsOf(result)).toBe('');
    expect(result.ok && result.images.length).toBe(6);
  });

  test('stored entries, JPEG and WebP images are accepted', () => {
    for (const [name, bytes] of [
      ['backdrop.jpg', jpegHeader(1920, 1080)],
      ['backdrop.webp', webpHeader(2000, 1000)],
      ['backdrop.png', pngHeader(8192, 8192)],
    ] as const) {
      const result = readThemeBundle(writeZip([{ name: 'theme.json', data: THEME }, { name, data: bytes }]));
      expect(errorsOf(result), name).toBe('');
    }
  });

  test('SVG export leftovers are repaired and reported', () => {
    const junk = '<svg xmlns="http://www.w3.org/2000/svg"><script/><path d="M0 0h1v1z"/></svg>';
    const result = readThemeBundle(writeZip([{ name: 'theme.json', data: THEME }, { name: 'icon.svg', data: junk }]));
    expect(errorsOf(result)).toBe('');
    expect(result.ok && result.images[0]?.cleaned).toEqual(['removed empty <script>']);
  });

  describe('archive attacks', () => {
    test('path traversal, absolute paths, folders and unknown names are refused', () => {
      for (const name of ['../theme.json', '/theme.json', 'x/../theme.json', 'themes/theme.json', 'C:\\theme.json', 'theme.json ', 'backdrop.gif', 'readme.txt', 'icon.jpg', 'backdrop-dim.png', 'icon-dark.jpg', 'backdrop-dark-dark.png', 'backdrop_dark.png']) {
        expectRefused([{ name: 'theme.json', data: THEME }, { name, data: 'x' }], /not an allowed file name/);
      }
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.svg', data: SVG, localName: '../backdrop.svg' }], /does not match the central directory/);
    });

    test('symlinks and directories are refused', () => {
      expectRefused([{ name: 'theme.json', data: '/etc/passwd', os: 3, externalAttrs: 0o120777 * 0x10000 }], /not a plain file/);
      expectRefused([{ name: 'theme.json', data: THEME, externalAttrs: 0x10 }], /not a plain file/);
      expect(readThemeBundle(writeZip([{ name: 'theme.json', data: THEME, os: 3, externalAttrs: 0o100644 * 0x10000 }])).ok).toBe(true);
    });

    test('duplicate names are refused, including case variants', () => {
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'theme.json', data: '{}' }], /more than once/);
      expectRefused([{ name: 'backdrop.svg', data: SVG }, { name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: pngHeader(1, 1) }], /only one "backdrop"/);
      expectRefused(
        [{ name: 'theme.json', data: THEME }, { name: 'icon-dark.svg', data: SVG }, { name: 'icon-dark.webp', data: webpHeader(1, 1) }],
        /only one "icon-dark"/,
      );
    });

    test('encrypted entries are refused', () => {
      expectRefused([{ name: 'theme.json', data: THEME, flags: 1 }], /encrypted/);
    });

    test('a zip bomb is refused from its declared size without inflating', () => {
      const started = performance.now();
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: new Uint8Array(64 * MIB), deflate: true }], /larger than 1048576 bytes/);
      expect(performance.now() - started).toBeLessThan(5000);
    });

    test('a zip bomb that lies about its size stops inflating at the declared size', () => {
      const bomb = writeZip([{ name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: new Uint8Array(64 * MIB), deflate: true, declaredSize: 1000 }]);
      expect(bomb.length).toBeLessThan(200 * 1024);
      const started = performance.now();
      expectRefused(bomb, /inflates to more than its declared size/);
      expect(performance.now() - started).toBeLessThan(1000);
    });

    test('size and checksum mismatches are refused', () => {
      expectRefused([{ name: 'theme.json', data: THEME, deflate: true, declaredSize: THEME.length + 5 }], /does not match its declared size/);
      expectRefused([{ name: 'theme.json', data: THEME, crc: 1234 }], /checksum/);
      expectRefused([{ name: 'theme.json', data: THEME, declaredSize: 10 }], /inconsistent sizes/);
    });

    test('oversized archives, too many entries and broken structure are refused', () => {
      expectRefused(new Uint8Array(10 * MIB + 1), /larger than/);
      expectRefused(new TextEncoder().encode('not a zip at all'), /Not a ZIP archive/);
      expectRefused(writeZip([{ name: 'theme.json', data: THEME }], { prefix: new TextEncoder().encode('MZ-prefix') }), /hidden data/);
      expectRefused(writeZip([{ name: 'theme.json', data: THEME }], { entryCount: 11 }), /between 1 and 10 files|damaged/);
      expectRefused([{ name: 'backdrop.svg', data: SVG }], /must contain "theme.json"/);
      expectRefused([{ name: 'theme.json', data: new Uint8Array([0x7b, 0xff, 0x7d]) }], /not valid UTF-8/);
      const truncated = writeZip([{ name: 'theme.json', data: THEME }]).subarray(0, 80);
      expectRefused(truncated, /Not a ZIP archive|truncated/);
    });
  });

  describe('image attacks', () => {
    test('SVGs with active content are refused', () => {
      for (const svg of [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://x.example/a.css);</style></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>',
      ]) {
        expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.svg', data: svg }], /active content/, 'invalid-image');
      }
    });

    test('dead external images in SVGs are removed, never kept', () => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x.example/a.png"/><path d="M0 0h1v1z"/></svg>';
      const result = readThemeBundle(writeZip([{ name: 'theme.json', data: THEME }, { name: 'backdrop.svg', data: svg }]));
      const image = result.ok ? result.images[0] : undefined;
      expect(image?.cleaned.length).toBeGreaterThan(0);
      expect(new TextDecoder().decode(image?.bytes)).not.toContain('x.example');
    });

    test('files whose bytes do not match their extension are refused', () => {
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: SVG }], /is not a PNG \(it looks like image\/svg\+xml\)/, 'invalid-image');
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'icon.svg', data: pngHeader(1, 1) }], /is not an SVG/, 'invalid-image');
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'icon.png', data: 'GIF89a' }], /is not a PNG/, 'invalid-image');
    });

    test('images too large in pixels are refused (decompression bombs)', () => {
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: pngHeader(60000, 60000) }], /60000x60000 pixels/, 'invalid-image');
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.jpg', data: jpegHeader(9000, 10) }], /9000x10/, 'invalid-image');
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.webp', data: webpHeader(10, 16000) }], /10x16000/, 'invalid-image');
      expectRefused([{ name: 'theme.json', data: THEME }, { name: 'backdrop.png', data: pngHeader(0, 10) }], /unreadable image header/, 'invalid-image');
    });
  });

  describe('installing', () => {
    test('a bundled image the theme does not use is refused', async () => {
      const bundle = readThemeBundle(writeZip([{ name: 'theme.json', data: THEME }, { name: 'icon.png', data: pngHeader(8, 8) }, { name: 'backdrop.svg', data: SVG }]));
      expect(bundle.ok).toBe(true);
      if (!bundle.ok) {
        return;
      }
      const engine = createBackdropEngine();
      const noIcon = JSON.stringify({ ...oceanBackdrop, sets: { base: { sources: [{ ...oceanBackdrop.sets.base.sources[0], brand: { icon: { $type: 'string', $value: 'none' } } }] } } });
      const result = await engine.validate('ocean', noIcon, { images: bundle.images });
      expect(result.errors.map((error) => error.code)).toEqual(['unused-image']);
      const missing = await engine.validate('ocean', bundle.theme, { images: bundle.images.filter((image) => image.slot === 'icon') });
      expect(missing.errors.map((error) => [error.code, error.tokenPath])).toEqual([['missing-image', 'backdrop.image']]);
    });

    test('only images from readThemeBundle are accepted', async () => {
      const engine = createBackdropEngine();
      const forged = { slot: 'backdrop', contentType: 'image/svg+xml', bytes: new Uint8Array(), cleaned: [] } as unknown as CheckedImage;
      const result = await engine.validate('ocean', THEME, { images: [forged] });
      expect(result.errors[0]?.code).toBe('invalid-image');
      expect(() => new CheckedImage(Symbol('x') as never, 'icon', null, 'image/png', new Uint8Array(), [])).toThrow(TypeError);
    });

    test('checked image bytes cannot be changed from outside', () => {
      const bundle = readThemeBundle(writeZip([{ name: 'theme.json', data: THEME }, { name: 'icon.png', data: pngHeader(8, 8) }]));
      const image = bundle.ok ? bundle.images[0] : undefined;
      image?.bytes.fill(0);
      expect(image?.bytes[0]).toBe(0x89);
    });
  });

  test('never throws on arbitrary or mutated archives', () => {
    const valid = writeZip([{ name: 'theme.json', data: THEME, deflate: true }, { name: 'icon.svg', data: SVG }]);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.uint8Array({ maxLength: 512 }),
          fc.array(fc.tuple(fc.nat(valid.length - 1), fc.integer({ min: 0, max: 255 })), { minLength: 1, maxLength: 8 }).map((edits) => {
            const copy = valid.slice();
            for (const [index, byte] of edits) {
              copy[index] = byte;
            }
            return copy;
          }),
        ),
        (bytes) => {
          const result = readThemeBundle(bytes);
          for (const error of result.errors) {
            expect(error.message).toMatch(/^[ -~]*$/);
            expect(error.message).not.toMatch(/[<>&`]/);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
