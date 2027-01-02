import { serviceWorker } from './sw-build.mjs';
import {
  existsSync,
  copyFileSync,
  cpSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
const read = (path) => readFileSync(path, 'utf8');
cpSync('src', 'dist', { recursive: true });
for (const name of readdirSync('example'))
  if (!name.endsWith('test.mjs')) copyFileSync('example/' + name, 'dist/' + name);
for (const name of [
  'pyodide.mjs',
  'pyodide.asm.mjs',
  'pyodide.asm.wasm',
  'pyodide-lock.json',
  'python_stdlib.zip',
])
  copyFileSync('node_modules/pyodide/' + name, 'dist/python/' + name);
const wheel = JSON.parse(read('dist/python/pyodide-lock.json')).packages.xxhash;
const local = 'dist/python/' + wheel.file_name;
if (!existsSync(local)) {
  const response = await fetch('https://cdn.jsdelivr.net/pyodide/v314.0.8/full/' + wheel.file_name);
  if (!response.ok) throw Error('xxhash: ' + response.status);
  writeFileSync(local, new Uint8Array(await response.arrayBuffer()));
}
if (createHash('sha256').update(readFileSync(local)).digest('hex') !== wheel.sha256)
  throw Error('xxhash checksum failed');
const root = '../../crates/python/';
const compat = {};
for (const path of readdirSync(root + 'compat/beancount', { recursive: true })) {
  if (path.endsWith('.py'))
    compat['/compat/beancount/' + path] = read(root + 'compat/beancount/' + path);
}
writeFileSync(
  'dist/python/compat.json',
  JSON.stringify({ compat, runner: read(root + 'src/runner.py') }),
);
const assets = readdirSync('dist', { recursive: true })
  .filter(
    (p) =>
      /\.(js|html|css|wasm|mjs|zip|json|whl)$/.test(p) && !['assets.json', 'sw.js'].includes(p),
  )
  .sort();
writeFileSync('dist/assets.json', JSON.stringify(assets));
writeFileSync(
  'dist/sw.js',
  serviceWorker(assets, (path) => readFileSync('dist/' + path)),
);

// Generate both sides from the same records used by the native bindings.
function type(rust) {
  if (rust.startsWith('Option<')) return type(rust.slice(7, -1)) + ' | null';
  if (rust.startsWith('Vec<')) return 'Array<' + type(rust.slice(4, -1)) + '>';
  if (rust.startsWith('HashMap<'))
    return 'Record<string,' + type(rust.slice(rust.indexOf(',') + 1, -1).trim()) + '>';
  return (
    {
      String: 'string',
      bool: 'boolean',
      i32: 'number',
      i64: 'number',
      u64: 'number',
      u8: 'number',
    }[rust] ?? rust
  );
}
function fields(body) {
  return [...body.matchAll(/(\w+): (HashMap<[^>]+>|[\w<>]+)/g)]
    .map(([, name, t]) => name + ': ' + type(t))
    .join('; ');
}
const schema = read('../../crates/api/src/schema.rs');
let records = '';
for (const [, kind, name, body] of schema.matchAll(
  /pub (struct|enum) (\w+) \{([\s\S]*?)\n    \}/g,
)) {
  if (kind === 'struct') records += 'export interface ' + name + ' { ' + fields(body) + ' }\n';
  else {
    const variants = [...body.matchAll(/^        (\w+)(?: \{([^}]*)\})?,/gm)];
    records +=
      'export type ' +
      name +
      ' = ' +
      variants
        .map(([, tag, props]) =>
          body.includes('{')
            ? '{ type: "' + tag + '"; ' + fields(props ?? '') + ' }'
            : JSON.stringify(tag),
        )
        .join(' | ') +
      '\n';
  }
}
writeFileSync('dist/records.d.ts', records);
