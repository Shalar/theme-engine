// Fails if the public declarations (everything reachable from dist/index.d.ts) contain `any`,
// or expose Terrazzo's types or the internal adapter.
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

const root = new URL('../dist/', import.meta.url).pathname;
const strip = (code) =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

const seen = new Set();
const queue = [join(root, 'index.d.ts'), join(root, 'runtime.d.ts'), join(root, 'bundle.d.ts')];
const problems = [];
while (queue.length > 0) {
  const file = queue.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch {
    console.error(`Missing ${relative(root, file)}; run the build first.`);
    process.exit(1);
  }
  const code = strip(source);
  for (const match of code.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)\.js['"]/g)) {
    queue.push(join(dirname(file), `${match[1]}.d.ts`));
  }
  const name = relative(root, file);
  const withoutStrings = code.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""');
  if (/\bany\b/.test(withoutStrings)) problems.push(`${name}: contains "any"`);
  if (/@terrazzo\//.test(code)) problems.push(`${name}: exposes @terrazzo types`);
  if (/TerrazzoAdapter/.test(code)) problems.push(`${name}: exposes the internal parser adapter`);
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Checked ${seen.size} public declaration files: no "any", no Terrazzo types.`);
