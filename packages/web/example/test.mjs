import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { crc32 } from './zip.js';

function makeZipBuffer(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of entries) {
    const nameBytes = encoder.encode(item.name);
    const raw = encoder.encode(item.data);
    const payload = new Uint8Array(deflateRawSync(raw));
    const crc = crc32(raw);

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);
    localParts.push(lfh, payload);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x0314, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += lfh.length + payload.length;
  }

  const cdSize = cdParts.reduce((n, p) => n + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + eocd.length);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return Buffer.from(out);
}

// The caller provides a fresh Chromium page and the example's HTTP URL.
export async function example(page, url, screenshots) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(url);

  // 1. Multi-file portfolio sample (zero Python, instant WASM load)
  await page.getByRole('button', { name: 'Multi-file portfolio' }).click();
  await page.getByText(/Multi-file Portfolio loaded/).waitFor({ timeout: 30000 });
  assert.match(await page.locator('#diagnostics').innerText(), /No diagnostics/);
  assert.equal(await page.locator('#entry-select option').count(), 3);
  const portfolioChecking = page.locator('#balances .row').filter({
    has: page.getByText('Assets:Checking', { exact: true }),
  });
  assert.match(await portfolioChecking.innerText(), /12678\.00 USD/);

  // Test BQL presets
  await page.getByRole('tab', { name: 'BQL Query' }).click();
  for (const preset of ['Balances', 'Expenses', 'Recent', 'Holdings', 'Accounts']) {
    await page.locator('#bql-presets').getByRole('button', { name: preset, exact: true }).click();
    await page.getByText(/Query complete/).waitFor({ timeout: 15000 });
    assert.ok((await page.locator('#query-result pre').innerText()).trim().length > 0, preset);
  }

  // Test Transactions search
  await page.getByRole('tab', { name: 'Transactions' }).click();
  await page.locator('#tx-search').fill('Apple');
  assert.match(await page.locator('#transactions').innerText(), /Buy Apple shares/);
  await page.locator('#tx-search').fill('');

  // 2. Editable playground (format via WASM + edit + reload)
  await page.getByRole('button', { name: 'Editable playground' }).click();
  await page.getByText(/Editable Playground loaded/).waitFor({ timeout: 30000 });
  await page.getByRole('tab', { name: 'Source & Editor' }).click();
  await page.getByRole('button', { name: 'Format' }).click();
  await page.getByText('Formatted with WASM formatter.').waitFor();
  const edited = (await page.locator('#source-editor').inputValue()).replace('5.50 USD', '15.50 USD').replace('-5.50 USD', '-15.50 USD');
  await page.locator('#source-editor').fill(edited);
  await page.getByRole('button', { name: 'Apply & Reload' }).click();
  await page.getByText(/Editable Playground loaded/).waitFor();
  await page.getByRole('tab', { name: 'Balances' }).click();
  const coffeeRow = page.locator('#balances .row').filter({
    has: page.getByText('Expenses:Coffee', { exact: true }),
  });
  assert.match(await coffeeRow.innerText(), /15\.50 USD/);

  // 3. ZIP repository upload (root directory stripping + include resolution)
  const zipBytes = makeZipBuffer([
    {
      name: 'demo-repo-main/main.bean',
      data: 'include "expenses.bean"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Equity:Opening USD\n2026-01-01 * "Init"\n  Assets:Cash 250.00 USD\n  Equity:Opening -250.00 USD\n',
    },
    {
      name: 'demo-repo-main/expenses.bean',
      data: '2026-01-01 open Expenses:Books USD\n2026-01-05 * "Bookshop" "Rust Guide"\n  Expenses:Books 42.00 USD\n  Assets:Cash -42.00 USD\n',
    },
  ]);
  await page.locator('#zip-input').setInputFiles({
    name: 'demo-repo.zip',
    mimeType: 'application/zip',
    buffer: zipBytes,
  });
  await page.getByText(/demo-repo\.zip \(demo-repo-main\/\) loaded/).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#entry-select').inputValue(), '/main.bean');
  const zipCash = page.locator('#balances .row').filter({
    has: page.getByText('Assets:Cash', { exact: true }),
  });
  assert.match(await zipCash.innerText(), /208\.00 USD/);
  await page.getByRole('tab', { name: 'Source & Editor' }).click();
  assert.match(await page.locator('#file-list').innerText(), /\/expenses\.bean/);

  // 4. Python plugin sample + offline Service Worker reload
  await page.getByRole('button', { name: 'Python plugin demo' }).press('Enter');
  await page.getByText(/Sample ledger loaded/).waitFor({ timeout: 120000 });
  const assets = page.locator('#balances .row').filter({
    has: page.getByText('Assets', { exact: true }),
  });
  assert.match(await assets.innerText(), /102\.00 USD/);
  assert.equal(
    await assets.locator('.amount').evaluate((e) => getComputedStyle(e).textAlign),
    'right',
  );
  assert.match(await page.locator('#diagnostics').innerText(), /No diagnostics/);
  await page.getByRole('tab', { name: 'Transactions' }).click();
  assert.match(await page.locator('#transactions').innerText(), /Coffee \(processed by plugin\)/);
  await page.getByRole('tab', { name: 'BQL Query' }).click();
  await page
    .locator('#query')
    .fill('SELECT account, sum(position) AS total GROUP BY account ORDER BY account');
  await page.getByRole('button', { name: 'Run query' }).click();
  await page.getByText(/Query complete/).waitFor();
  assert.match(await page.locator('#query-result').innerText(), /account\s+total[\s\S]*Assets:Cash/);

  if (screenshots) {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.getByRole('tab', { name: 'Balances' }).click();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: screenshots + '/web-light.png', fullPage: true });
  }

  const light = await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  const dark = await page.locator('html').evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.notEqual(dark, light);

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
      );
  });

  await page.context().setOffline(true);
  try {
    await page.reload();
    await page.getByRole('button', { name: 'Python plugin demo' }).press('Enter');
    await page.getByText(/Sample ledger loaded/).waitFor({ timeout: 120000 });
    await page.getByRole('tab', { name: 'Transactions' }).click();
    assert.match(await page.locator('#transactions').innerText(), /Coffee \(processed by plugin\)/);
  } finally {
    await page.context().setOffline(false);
  }

  // 5. Local folder via File System Access API (OPFS mock) + diagnostic jump-to-source
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('main.bean', { create: true });
    const stream = await handle.createWritable();
    await stream.write(
      `include "extra.bean"
2000-01-01 open Assets:Cash USD
2000-01-01 open Assets:Savings USD
2000-01-01 open Equity:Opening USD
2000-01-01 * "Opening balance"
  Assets:Cash  80.00 USD
  Assets:Savings  20.00 USD
  Equity:Opening  -100.00 USD
2000-01-02 balance Assets:Cash 90.00 USD
`,
    );
    await stream.close();
    const extra = await root.getFileHandle('extra.bean', { create: true });
    const extraStream = await extra.createWritable();
    await extraStream.write('2000-01-01 open Expenses:Misc USD\n');
    await extraStream.close();
    window.showDirectoryPicker = async () => root;
  });
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await page.getByText(/1 diagnostic\)/).waitFor({ timeout: 30000 });
  assert.match(await page.locator('#diagnostics').innerText(), /main\.bean:9/);
  await page.locator('#diagnostics .diagnostic-item').first().click();
  await page.locator('#source-viewer .code-line.has-error[data-line="9"]').waitFor();

  // 6. webkitdirectory fallback when showDirectoryPicker is unavailable
  await page.evaluate(() => {
    window.showDirectoryPicker = undefined;
  });
  const tmpDir = mkdtempSync(join(tmpdir(), 'superbean-dir-'));
  try {
    writeFileSync(tmpDir + '/main.bean', 'include "part.bean"\n2026-01-01 open Assets:Wallet USD\n');
    writeFileSync(
      tmpDir + '/part.bean',
      '2026-01-01 open Equity:Opening USD\n2026-01-01 * "Cash"\n  Assets:Wallet 55.00 USD\n  Equity:Opening -55.00 USD\n',
    );
    await page.locator('#dir-input').setInputFiles(tmpDir);
    await page.getByText(new RegExp(basename(tmpDir) + ' loaded')).waitFor({ timeout: 30000 });
    const wallet = page.locator('#balances .row').filter({
      has: page.getByText('Assets:Wallet', { exact: true }),
    });
    assert.match(await wallet.innerText(), /55\.00 USD/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  if (screenshots) {
    await page.getByRole('tab', { name: 'Balances' }).click();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: screenshots + '/web-dark.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: screenshots + '/web-dark-mobile.png', fullPage: true });
  }
}
