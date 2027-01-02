import { strict as assert } from 'node:assert';
import { deflateRawSync } from 'node:zlib';
import { extractZip, crc32 } from '../example/zip.js';
import { detectEntry } from '../example/sources.js';
import { loadLedger, memorySource } from '../dist/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of entries) {
    const nameBytes = encoder.encode(item.name);
    const raw = typeof item.data === 'string' ? encoder.encode(item.data) : item.data;
    const method = item.method ?? 0;
    const payload = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const crc = item.badCrc ? ((crc32(raw) ^ 0xffffffff) >>> 0) : crc32(raw);
    const flags = item.encrypted ? 1 : 0;
    const extAttr = item.extAttr ?? 0;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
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
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(38, extAttr, true);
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

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export async function testZip() {
  const archive = buildZip([
    {
      name: 'ledger-repo-main/',
      data: '',
      method: 0,
    },
    {
      name: 'ledger-repo-main/main.bean',
      data: 'include "sub/expenses.bean"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Equity:Opening USD\n2026-01-01 * "Init"\n  Assets:Cash 100.00 USD\n  Equity:Opening -100.00 USD\n',
      method: 8,
    },
    {
      name: 'ledger-repo-main/sub/expenses.bean',
      data: '2026-01-01 open Expenses:Coffee USD\n2026-01-02 * "Cafe" "Latte"\n  Expenses:Coffee 4.50 USD\n  Assets:Cash -4.50 USD\n',
      method: 0,
    },
    {
      name: '__MACOSX/ledger-repo-main/._main.bean',
      data: 'junk',
      method: 0,
    },
    {
      name: 'ledger-repo-main/.DS_Store',
      data: 'junk',
      method: 0,
    },
    {
      name: 'ledger-repo-main/.git/HEAD',
      data: 'ref: refs/heads/main\n',
      method: 0,
    },
    {
      name: 'ledger-repo-main/link.bean',
      data: '/etc/passwd',
      method: 0,
      extAttr: (0o120777 << 16) >>> 0,
    },
  ]);

  const extracted = await extractZip(archive);
  assert.equal(extracted.strippedRoot, 'ledger-repo-main');
  assert.equal(extracted.skipped, 4);
  assert.deepEqual(Object.keys(extracted.files).sort(), ['/main.bean', '/sub/expenses.bean']);

  const detected = await detectEntry(Object.keys(extracted.files), async (p) =>
    decoder.decode(extracted.files[p]),
  );
  assert.equal(detected.entry, '/main.bean');

  const snapshot = await loadLedger({
    entry: detected.entry,
    files: memorySource(extracted.files),
  });
  try {
    const errors = await snapshot.errors();
    assert.equal(errors.length, 0, JSON.stringify(errors));
    const balances = await snapshot.balances(0, 100, undefined, true);
    const cash = balances.find((b) => b.account === 'Assets:Cash');
    assert.equal(cash.lots[0].units.number, '95.50');
    const coffee = balances.find((b) => b.account === 'Expenses:Coffee');
    assert.equal(coffee.lots[0].units.number, '4.50');
  } finally {
    snapshot.close();
  }

  // Zip-slip protection
  await assert.rejects(
    () => extractZip(buildZip([{ name: '../evil.bean', data: 'bad', method: 0 }])),
    /Unsafe ZIP entry path/,
  );

  // Bad CRC-32 protection
  await assert.rejects(
    () => extractZip(buildZip([{ name: 'main.bean', data: 'hello', method: 8, badCrc: true }])),
    /CRC-32 mismatch/,
  );

  // Encrypted entry rejection
  await assert.rejects(
    () => extractZip(buildZip([{ name: 'secret.bean', data: 'hello', method: 0, encrypted: true }])),
    /Encrypted ZIP entries are not supported/,
  );

  // Size limit / zip-bomb protection
  await assert.rejects(
    () =>
      extractZip(buildZip([{ name: 'big.bean', data: 'A'.repeat(2048), method: 8 }]), {
        maxTotalBytes: 1024,
      }),
    /maximum/,
  );
}
