// Reports browser bundle sizes and fails if an entry point exceeds its gzip budget.
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
const entries = [
  { label: 'runtime (snapshots, no parser)', file: 'runtime.js', external: [], budget: 12.5 * 1024 },
  { label: 'engine + @terrazzo/parser', file: 'index.js', external: [], budget: 75 * 1024 },
  { label: 'engine only (parser external)', file: 'index.js', external: ['@terrazzo/parser'], budget: Infinity },
];

let failed = false;
for (const entry of entries) {
  const result = await build({
    entryPoints: [new URL(`../dist/${entry.file}`, import.meta.url).pathname],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    // Terrazzo's default file loader lazily imports node:fs/promises; the engine never calls it.
    external: ['node:*', ...entry.external],
    logLevel: 'error',
    metafile: true,
  });
  const code = result.outputFiles[0].contents;
  const gzip = gzipSync(code, { level: 9 }).length;
  const over = gzip > entry.budget;
  failed ||= over;
  const budget = Number.isFinite(entry.budget) ? `  (budget ${kb(entry.budget)}${over ? ', EXCEEDED' : ''})` : '';
  console.log(`${entry.label.padEnd(32)} ${kb(code.length).padStart(10)} min ${kb(gzip).padStart(10)} gzip${budget}`);
  if (entry.file === 'runtime.js') {
    const inputs = Object.keys(result.metafile.inputs);
    if (inputs.some((input) => input.includes('@terrazzo') || input.includes('colorjs'))) {
      console.error('The runtime entry must not include the parser.');
      failed = true;
    }
  }
  // Bundle unpacking (fflate, icon-resolver) is server-side only; it must never reach these entries.
  const inputs = Object.keys(result.metafile.inputs);
  if (inputs.some((input) => input.includes('fflate') || input.includes('icon-resolver') || input.includes('src/bundle/zip'))) {
    console.error(`The ${entry.file} entry must not include the bundle reader.`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
