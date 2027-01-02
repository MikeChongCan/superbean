import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { update } from './update.mjs';
import { fixtures } from './fixtures.mjs';
import { example } from '../example/test.mjs';
import { check, run, bench } from './check.mjs';
import { testZip } from './zip.test.mjs';

const root = new URL('../dist/', import.meta.url);
const postingFiles = new URL('../../../crates/python/tests/fixtures/', import.meta.url);
const postingFile = (name) => readFile(new URL(name, postingFiles), 'utf8');
const postingReply = {
  ledger: await postingFile('posting_reply.bean'),
  plugins: {
    'edit_postings.py': await postingFile('edit_postings.py'),
    'check_postings.py': await postingFile('check_postings.py'),
  },
};
const types = {
  wasm: 'application/wasm',
  mjs: 'text/javascript',
  js: 'text/javascript',
  html: 'text/html',
  css: 'text/css',
  json: 'application/json',
};
async function browser() {
  const server = createServer(async (req, res) => {
    try {
      const path = req.url === '/' ? 'index.html' : req.url.slice(1);
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      const url = new URL(path, root);
      if (!url.href.startsWith(root.href)) throw Error('invalid path');
      res.setHeader('Content-Type', types[path.split('.').pop()] ?? 'application/octet-stream');
      if (path === 'isolated.html') {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        return res.end('<!doctype html><title>Isolated worker tests</title>');
      }
      res.setHeader('Cache-Control', 'no-store');
      if (path === 'test.html') return res.end('<!doctype html><title>Worker tests</title>');
      if (path === 'check.mjs')
        return res.end(
          (await readFile(new URL('check.mjs', import.meta.url), 'utf8')).replace(
            '../dist/index.js',
            './index.js',
          ),
        );
      res.end(await readFile(url));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let session;
  try {
    let executablePath;
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      executablePath =
        homedir() +
        '/Library/Caches/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-mac-arm64/chrome-headless-shell';
      if (!existsSync(executablePath)) executablePath = undefined;
      else
        assert.equal(
          createHash('sha256')
            .update(await readFile(executablePath))
            .digest('hex'),
          '83a1c817c918894af63c481d9a43ea62a762eed6e9236aa872b6d768dc8428b2',
        );
    }
    session = await chromium.launch({ headless: true, executablePath });
    console.log('Chromium', session.version());
    await update(session);
    console.log('Service worker update passed');
    const page = await session.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (e) => console.error(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 300));
    });
    await page.goto(url + 'test.html');
    await page.evaluate(async () => {
      window.tests = await import('./check.mjs');
    });
    await page.evaluate((fixture) => window.tests.check(fixture), postingReply);
    console.log('Chromium binding checks passed');
    const isolated = await session.newPage();
    await isolated.goto(url + 'isolated.html');
    await isolated.evaluate(async () => {
      if (!crossOriginIsolated) throw Error('Missing isolation headers');
      const { loadLedger, directorySource } = await import('./index.js');
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle('main.bean', { create: true });
      const stream = await file.createWritable();
      await stream.write('2020-01-01 open Assets:Browser\n');
      await stream.close();
      const files = directorySource(root);
      if (
        !(await files.exists('/main.bean')) ||
        (await files.exists('/missing')) ||
        !(await files.list('/')).some((c) => c.name === 'main.bean')
      )
        throw Error('file source');
      const s = await loadLedger({ entry: '/main.bean', files });
      try {
        if (s.count !== 1) throw Error('directory load');
      } finally {
        s.close();
      }
      const child = await root.getFileHandle('nested.bean', { create: true });
      const out = await child.createWritable();
      await out.write('2020-01-01 open Assets:Nested\n' + '; data\n'.repeat(14000));
      await out.close();
      const main = await file.createWritable();
      await main.write('plugin "nested"\n');
      await main.close();
      const plugin = `from beancount import loader
__plugins__=['run']
def run(entries,opts):
    entries,errors,_=loader.load_file('/nested.bean')
    return entries,errors
`;
      const result = await loadLedger({
        entry: '/main.bean',
        files,
        plugins: { files: { 'nested.py': plugin } },
      });
      try {
        if (result.count !== 1 || (await result.directives())[0].kind.account !== 'Assets:Nested')
          throw Error(JSON.stringify(await result.errors()));
      } finally {
        result.close();
      }
    });
    await isolated.close();
    const app = await session.newPage({ viewport: { width: 390, height: 844 } });
    app.on('pageerror', (e) => console.error(e.message));
    app.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 300));
    });
    await example(app, url, process.env.SUPERBEAN_WEB_SCREENSHOTS);
    assert(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('Example and offline reload passed');
    await app.close();
    const timing = await session.newPage();
    await timing.goto(url);
    await timing.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise((done) =>
          navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }),
        );
    });
    assert.equal(
      await timing.evaluate(async () =>
        (
          await Promise.all(
            (await caches.keys()).map(
              async (name) =>
                (await (await caches.open(name)).keys()).filter((r) => r.url.includes('/python/'))
                  .length,
            ),
          )
        ).reduce((a, b) => a + b, 0),
      ),
      0,
    );
    console.log(
      'Chromium timing',
      await timing.evaluate(async () => (await import('./check.mjs')).bench()),
    );
    if (!process.argv.includes('--smoke'))
      console.log('Chromium', await fixtures((a) => page.evaluate((a) => window.tests.run(a), a)));
  } finally {
    await session?.close();
    server.close();
  }
}
for (const path of [
  'core_bg.wasm',
  'python/pyodide.asm.wasm',
  'python/python_stdlib.zip',
  'python/compat.json',
]) {
  const data = await readFile(new URL(path, root));
  console.log(path, data.length, 'gzip', gzipSync(data, { level: 9 }).length);
}
if (!process.argv.includes('--browser')) {
  await testZip();
  console.log('ZIP extractor tests passed');
  await check(postingReply);
  console.log('Node binding checks passed');
  console.log('Node timing', await bench());
  if (!process.argv.includes('--smoke')) console.log('Node', await fixtures(run));
}
if (!process.argv.includes('--node')) await browser();
