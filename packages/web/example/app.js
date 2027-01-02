import { loadLedger, memorySource, directorySource, format } from './index.js';
import { extractZip } from './zip.js';
import { SAMPLES, BQL_PRESETS } from './samples.js';
import {
  detectEntry,
  listDirectoryHandle,
  fromFileList,
  fromSingleFile,
  fromDataTransfer,
} from './sources.js';

const TX_PAGE_SIZE = 50;
const THEMES = ['auto', 'light', 'dark'];
const THEME_KEY = 'superbean-theme';
const decoder = new TextDecoder('utf-8', { fatal: false });
const encoder = new TextEncoder();

const $ = (id) => document.getElementById(id);

let snapshot;
let controller;
let generation = 0;
let activeTab = 'balances';
let activeRoot = 'ALL';
let txPage = 0;
let sourceState = null;
let loaded = {
  directives: [],
  transactions: [],
  errors: [],
  balances: [],
  loadMs: 0,
};
let selectedSourcePath = null;
let editorShowsLines = false;
let dragDepth = 0;

// Service worker stays non-blocking on failure and never caches /python/ eagerly.
const offlineReady =
  'serviceWorker' in navigator
    ? navigator.serviceWorker
        .register('./sw.js')
        .then(async (registration) => {
          const installing = registration.installing;
          const failed = new Promise((_, reject) => {
            if (!installing) return;
            const check = () => {
              if (installing.state === 'redundant') {
                reject(new Error('Offline cache install failed'));
              }
            };
            installing.addEventListener('statechange', check);
            check();
          });
          await Promise.race([navigator.serviceWorker.ready, failed]);
          if (!navigator.serviceWorker.controller) {
            await new Promise((resolve) =>
              navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
            );
          }
        })
        .catch((error) => {
          $('status').textContent = `Offline cache unavailable: ${error.message}`;
        })
    : Promise.resolve();

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function applyTheme(theme) {
  const next = THEMES.includes(theme) ? theme : 'auto';
  if (next === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  const label = next[0].toUpperCase() + next.slice(1);
  $('theme-toggle').textContent = `Theme: ${label}`;
}

function initTheme() {
  let saved = 'auto';
  try {
    saved = localStorage.getItem(THEME_KEY) || 'auto';
  } catch {
    // Ignore storage errors in private contexts.
  }
  applyTheme(saved);
  $('theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme || 'auto';
    const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
    applyTheme(next);
    try {
      if (next === 'auto') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  });
}

async function allPages(read) {
  const result = [];
  for (let start = 0; ; start += 200) {
    const page = await read(start, 200);
    result.push(...page);
    if (page.length < 200) return result;
  }
}

function formatLots(lots) {
  if (!lots || !lots.length) return '—';
  return lots.map((lot) => `${lot.units.number} ${lot.units.currency}`).join(' · ');
}

function toText(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return decoder.decode(value);
  if (value && value.bytes) return decoder.decode(value.bytes);
  return '';
}

function accountDepthClass(account) {
  const depth = account.split(':').length - 1;
  if (depth <= 0) return 'account-depth-0';
  if (depth === 1) return 'account-depth-1';
  if (depth === 2) return 'account-depth-2';
  return 'account-depth-deep';
}

function setStatus(text) {
  $('status').textContent = text;
}

function switchTab(tab) {
  activeTab = tab;
  for (const btn of document.querySelectorAll('.tab')) {
    const selected = btn.dataset.tab === tab;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-selected', String(selected));
  }
  for (const name of ['balances', 'transactions', 'query', 'source', 'diagnostics']) {
    $('panel-' + name).hidden = name !== tab;
  }
  if (tab === 'source') renderSourcePane();
}

function renderDiagnosticsInto(target, errors) {
  target.replaceChildren();
  if (!errors.length) {
    target.append(el('p', 'No diagnostics', 'empty'));
    return;
  }
  const ul = el('ul', null, 'list diag-list');
  for (const err of errors) {
    const li = el('li');
    const btn = el('button', null, 'diagnostic-item');
    btn.type = 'button';
    btn.append(
      el('span', err.message),
      el('small', `${err.filename}:${err.line} · ${err.code}`),
    );
    btn.addEventListener('click', () => jumpToDiagnostic(err));
    li.append(btn);
    ul.append(li);
  }
  target.append(ul);
}

function renderBalances() {
  const query = $('balance-search').value.trim().toLowerCase();
  const rows = loaded.balances.filter((row) => {
    if (activeRoot !== 'ALL' && row.account !== activeRoot && !row.account.startsWith(activeRoot + ':')) {
      return false;
    }
    if (query && !row.account.toLowerCase().includes(query)) return false;
    return true;
  });

  const target = $('balances');
  target.replaceChildren();
  if (!rows.length) {
    target.append(el('p', 'No matching balances', 'empty'));
    return;
  }
  const ul = el('ul', null, 'list');
  for (const row of rows) {
    const li = el('li');
    const line = el('div', null, 'row');
    const acct = el('span', row.account, accountDepthClass(row.account));
    const amt = el('span', formatLots(row.lots), 'amount');
    line.append(acct, amt);
    li.append(line);
    ul.append(li);
  }
  target.append(ul);
}

function filteredTransactions() {
  const query = $('tx-search').value.trim().toLowerCase();
  if (!query) return loaded.transactions;
  return loaded.transactions.filter((d) => {
    const tx = d.kind.transaction;
    if (d.date.includes(query)) return true;
    if ((tx.payee || '').toLowerCase().includes(query)) return true;
    if ((tx.narration || '').toLowerCase().includes(query)) return true;
    if ((tx.tags || []).some((t) => ('#' + t).toLowerCase().includes(query))) return true;
    if (tx.postings.some((p) => p.account.toLowerCase().includes(query))) return true;
    return false;
  });
}

function renderTransactions() {
  const items = filteredTransactions();
  const totalPages = Math.max(1, Math.ceil(items.length / TX_PAGE_SIZE));
  if (txPage >= totalPages) txPage = totalPages - 1;
  const start = txPage * TX_PAGE_SIZE;
  const slice = items.slice(start, start + TX_PAGE_SIZE);

  $('tx-page-info').textContent = items.length
    ? `${start + 1}–${start + slice.length} of ${items.length}`
    : '0–0 of 0';
  $('tx-prev').disabled = txPage <= 0;
  $('tx-next').disabled = txPage >= totalPages - 1;

  const target = $('transactions');
  target.replaceChildren();
  if (!slice.length) {
    target.append(el('p', 'No transactions', 'empty'));
    return;
  }
  const ul = el('ul', null, 'list');
  for (const directive of slice) {
    const tx = directive.kind.transaction;
    const li = el('li');
    const row = el('div', null, 'row');
    row.append(
      el(
        'span',
        [tx.payee, tx.narration].filter(Boolean).join(' · ') || 'No description',
        'transaction-title',
      ),
      el('span', directive.date, 'muted small-text'),
    );
    li.append(row);
    if (tx.tags && tx.tags.length) {
      const meta = el('div', null, 'tx-meta');
      for (const tag of tx.tags) meta.append(el('span', `#${tag}`, 'tag-chip'));
      li.append(meta);
    }
    const postings = el('ul', null, 'postings');
    for (const posting of tx.postings) {
      const line = el('li', null, 'row');
      line.append(
        el('span', posting.account),
        el('span', `${posting.amount.number} ${posting.amount.currency}`, 'amount'),
      );
      postings.append(line);
    }
    li.append(postings);
    ul.append(li);
  }
  target.append(ul);
}

function renderSummary() {
  $('kpi-time').textContent = `${loaded.loadMs} ms`;
  $('kpi-directives').textContent = String(loaded.directives.length);
  $('kpi-transactions').textContent = String(loaded.transactions.length);
  $('kpi-errors').textContent = String(loaded.errors.length);
  $('kpi-errors').classList.toggle('kpi-error', loaded.errors.length > 0);
  $('diag-badge').hidden = loaded.errors.length === 0;
  $('diag-badge').textContent = String(loaded.errors.length);
}

async function readSourceText(path) {
  if (!sourceState) return '';
  if (sourceState.memoryFiles && Object.hasOwn(sourceState.memoryFiles, path)) {
    return toText(sourceState.memoryFiles[path]);
  }
  if (sourceState.fileSource) {
    return toText(await sourceState.fileSource.read(path));
  }
  return '';
}

function renderFileList() {
  const list = $('file-list');
  list.replaceChildren();
  const paths = sourceState?.paths || [];
  if (!paths.length) {
    list.append(el('li', 'No files', 'muted small-text'));
    return;
  }
  for (const path of paths) {
    const li = el('li');
    const btn = el('button', path, 'file-btn');
    btn.type = 'button';
    if (path === selectedSourcePath) btn.classList.add('active');
    btn.addEventListener('click', () => {
      selectedSourcePath = path;
      editorShowsLines = false;
      renderSourcePane();
    });
    li.append(btn);
    list.append(li);
  }
}

async function renderSourcePane(highlightLine = null) {
  if (!sourceState) return;
  if (!selectedSourcePath || !sourceState.paths.includes(selectedSourcePath)) {
    selectedSourcePath = sourceState.entry;
  }
  renderFileList();
  $('source-path').textContent = selectedSourcePath || '—';

  const canEdit = Boolean(sourceState.editable && selectedSourcePath === sourceState.entry);
  $('format-btn').hidden = !canEdit;
  $('apply-btn').hidden = !canEdit;
  $('download-btn').hidden = !canEdit;
  $('toggle-source-mode').hidden = !canEdit;
  $('toggle-source-mode').textContent = editorShowsLines ? 'Edit text' : 'View lines';

  const editor = $('source-editor');
  const viewer = $('source-viewer');

  if (canEdit && !editorShowsLines) {
    const text = await readSourceText(selectedSourcePath);
    if (editor.value !== text) editor.value = text;
    editor.hidden = false;
    viewer.hidden = true;
    return;
  }

  editor.hidden = true;
  viewer.hidden = false;
  viewer.replaceChildren(el('p', 'Loading file...', 'empty'));

  let text;
  try {
    text = await readSourceText(selectedSourcePath);
  } catch (error) {
    viewer.replaceChildren(el('p', `Failed to read file: ${error.message}`, 'empty'));
    return;
  }

  const errorLines = new Set(
    loaded.errors.filter((e) => e.filename === selectedSourcePath).map((e) => e.line),
  );
  const lines = text.split(/\r?\n/);
  const frag = document.createDocumentFragment();
  let targetRow = null;
  for (let i = 0; i < lines.length; i++) {
    const num = i + 1;
    const row = el('div', null, 'code-line');
    row.dataset.line = String(num);
    if (errorLines.has(num) || highlightLine === num) row.classList.add('has-error');
    row.append(el('span', String(num), 'line-num'), el('span', lines[i] || ' ', 'line-text'));
    if (highlightLine === num) targetRow = row;
    frag.append(row);
  }
  viewer.replaceChildren(frag);
  if (targetRow) targetRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

async function jumpToDiagnostic(err) {
  if (!err.filename) return;
  if (sourceState && sourceState.paths.includes(err.filename)) {
    selectedSourcePath = err.filename;
    editorShowsLines = true;
  }
  switchTab('source');
  await renderSourcePane(err.line);
}

function populateEntrySelect() {
  const controls = $('source-controls');
  const select = $('entry-select');
  select.replaceChildren();
  const candidates = sourceState?.candidates || [];
  if (!sourceState || !candidates.length) {
    controls.hidden = true;
    return;
  }
  for (const path of candidates) {
    const opt = document.createElement('option');
    opt.value = path;
    opt.textContent = path;
    if (path === sourceState.entry) opt.selected = true;
    select.append(opt);
  }
  select.disabled = candidates.length <= 1;
  controls.hidden = false;
}

async function loadCurrentSource(preserveTab = false) {
  if (!sourceState) return;
  const current = ++generation;
  controller?.abort();
  controller = new AbortController();
  const previous = snapshot;
  snapshot = undefined;
  if (previous) await previous.close();

  if (!preserveTab) $('results').hidden = true;
  setStatus(`Loading ${sourceState.label}...`);
  populateEntrySelect();

  const fileSource = sourceState.memoryFiles
    ? memorySource(sourceState.memoryFiles)
    : sourceState.fileSource;

  try {
    await offlineReady;
    if (current !== generation) return;
    const t0 = performance.now();
    const handle = await loadLedger({
      entry: sourceState.entry,
      files: fileSource,
      plugins: sourceState.plugins,
      signal: controller.signal,
    });
    if (current !== generation) {
      await handle.close();
      return;
    }
    const rollup = $('rollup-toggle').checked;
    const [directives, errors, balances] = await Promise.all([
      allPages((s, c) => handle.directives(s, c)),
      allPages((s, c) => handle.errors(s, c)),
      allPages((s, c) => handle.balances(s, c, undefined, rollup)),
    ]);
    if (current !== generation) {
      await handle.close();
      return;
    }
    snapshot = handle;
    loaded = {
      directives,
      transactions: directives.filter((d) => d.kind.type === 'Transaction'),
      errors,
      balances,
      loadMs: Math.round(performance.now() - t0),
    };
    txPage = 0;
    if (!preserveTab) {
      selectedSourcePath = sourceState.entry;
      editorShowsLines = false;
      activeRoot = 'ALL';
      for (const chip of document.querySelectorAll('#balance-roots .chip')) {
        chip.classList.toggle('active', chip.dataset.root === 'ALL');
      }
      $('balance-search').value = '';
      $('tx-search').value = '';
      $('query-result').replaceChildren();
      $('query-status').textContent = '';
    }
    renderSummary();
    renderBalances();
    renderTransactions();
    renderDiagnosticsInto($('diagnostics'), errors);
    renderDiagnosticsInto($('diagnostics-full'), errors);
    $('results').hidden = false;
    if (preserveTab) {
      if (activeTab === 'source') await renderSourcePane();
    } else {
      switchTab(activeTab === 'source' && sourceState.editable ? 'source' : 'balances');
    }
    setStatus(
      `${sourceState.label} loaded (${loaded.loadMs} ms · ${errors.length} diagnostic${errors.length === 1 ? '' : 's'})`,
    );
  } catch (error) {
    if (current === generation) setStatus(`Failed to load ledger: ${error.message}`);
  }
}

async function openMemoryRepo(files, label, opts = {}) {
  const paths = Object.keys(files).sort();
  const detected = await detectEntry(paths, async (p) => toText(files[p]));
  const entry = opts.entry || detected.entry;
  const candidates = opts.entry
    ? [opts.entry, ...detected.candidates.filter((p) => p !== opts.entry)]
    : detected.candidates;
  if (!entry) {
    setStatus(`No .bean or .beancount files found in ${label}.`);
    return;
  }
  sourceState = {
    label,
    entry,
    candidates,
    paths,
    memoryFiles: { ...files },
    fileSource: null,
    plugins: opts.plugins,
    editable: Boolean(opts.editable),
  };
  await loadCurrentSource(false);
}

async function openDirectoryHandle(handle) {
  const label = handle.name || 'Local folder';
  setStatus(`Scanning ${label}...`);
  const { paths, truncated } = await listDirectoryHandle(handle);
  const fs = directorySource(handle);
  const { entry, candidates } = await detectEntry(paths, async (p) => toText(await fs.read(p)));
  if (!entry) {
    setStatus(`No .bean or .beancount files found in ${label}.`);
    return;
  }
  sourceState = {
    label: truncated ? `${label} (first ${paths.length} files)` : label,
    entry,
    candidates,
    paths,
    memoryFiles: null,
    fileSource: fs,
    plugins: undefined,
    editable: false,
  };
  await loadCurrentSource(false);
}

async function openZipFile(file) {
  try {
    setStatus(`Extracting ${file.name}...`);
    const buf = await file.arrayBuffer();
    const { files, strippedRoot } = await extractZip(buf);
    const label = strippedRoot ? `${file.name} (${strippedRoot}/)` : file.name;
    await openMemoryRepo(files, label, { editable: false });
  } catch (error) {
    setStatus(`Failed to open ZIP: ${error.message}`);
  }
}

async function openSingleFileObj(file) {
  try {
    const result = await fromSingleFile(file);
    await openMemoryRepo(result.files, result.label, {
      entry: result.entry,
      editable: true,
    });
  } catch (error) {
    setStatus(`Failed to open file: ${error.message}`);
  }
}

async function openFileListObj(fileList) {
  try {
    const result = await fromFileList(fileList);
    await openMemoryRepo(result.files, result.label, { editable: false });
  } catch (error) {
    setStatus(`Failed to open files: ${error.message}`);
  }
}

async function runQuery() {
  const current = snapshot;
  if (!current) return;
  $('query-status').textContent = 'Querying...';
  $('query-result').replaceChildren();
  const t0 = performance.now();
  try {
    const table = await current.query($('query').value);
    if (snapshot !== current) return;
    const ms = Math.round(performance.now() - t0);
    $('query-result').append(el('pre', table.text || 'No results'));
    $('query-status').textContent = `Query complete (${ms} ms)`;
  } catch (error) {
    if (snapshot === current) $('query-status').textContent = `Query failed: ${error.message}`;
  }
}

function wirePresets() {
  const bar = $('bql-presets');
  for (const preset of BQL_PRESETS) {
    const btn = el('button', preset.label, 'chip');
    btn.type = 'button';
    btn.addEventListener('click', () => {
      $('query').value = preset.sql;
      runQuery();
    });
    bar.append(btn);
  }
}

function wireControls() {
  $('sample-portfolio').addEventListener('click', () => {
    const s = SAMPLES.portfolio;
    openMemoryRepo(s.files, s.label, { entry: s.entry, editable: false });
  });
  $('sample-plugin').addEventListener('click', () => {
    const s = SAMPLES.plugin;
    openMemoryRepo(s.files, s.label, { entry: s.entry, plugins: s.plugins, editable: false });
  });
  $('sample-playground').addEventListener('click', () => {
    const s = SAMPLES.playground;
    openMemoryRepo(s.files, s.label, { entry: s.entry, editable: true });
  });

  $('open-file').addEventListener('click', () => {
    $('file-input').value = '';
    $('file-input').click();
  });
  $('file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) openSingleFileObj(file);
  });

  $('open-zip').addEventListener('click', () => {
    $('zip-input').value = '';
    $('zip-input').click();
  });
  $('zip-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) openZipFile(file);
  });

  $('folder').addEventListener('click', async () => {
    if (window.showDirectoryPicker) {
      try {
        await openDirectoryHandle(await window.showDirectoryPicker({ mode: 'read' }));
      } catch (error) {
        if (error.name !== 'AbortError') setStatus(`Failed to open folder: ${error.message}`);
      }
      return;
    }
    $('dir-input').value = '';
    $('dir-input').click();
  });
  $('dir-input').addEventListener('change', (e) => {
    if (e.target.files?.length) openFileListObj(e.target.files);
  });

  $('entry-select').addEventListener('change', async (e) => {
    if (!sourceState) return;
    sourceState.entry = e.target.value;
    selectedSourcePath = sourceState.entry;
    await loadCurrentSource(false);
  });
  $('reload-source').addEventListener('click', async () => {
    if (!sourceState) return;
    if (sourceState.editable && !$('source-editor').hidden) {
      sourceState.memoryFiles[sourceState.entry] = $('source-editor').value;
    }
    await loadCurrentSource(true);
  });

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }
  $('kpi-errors-btn').addEventListener('click', () => switchTab('diagnostics'));
  $('view-all-diag').addEventListener('click', () => switchTab('diagnostics'));

  for (const chip of document.querySelectorAll('#balance-roots .chip')) {
    chip.addEventListener('click', () => {
      activeRoot = chip.dataset.root;
      for (const c of document.querySelectorAll('#balance-roots .chip')) {
        c.classList.toggle('active', c === chip);
      }
      renderBalances();
    });
  }
  $('balance-search').addEventListener('input', renderBalances);
  $('rollup-toggle').addEventListener('change', async () => {
    const current = snapshot;
    if (!current) return;
    const rollup = $('rollup-toggle').checked;
    const balances = await allPages((s, c) => current.balances(s, c, undefined, rollup));
    if (snapshot !== current) return;
    loaded.balances = balances;
    renderBalances();
  });

  $('tx-search').addEventListener('input', () => {
    txPage = 0;
    renderTransactions();
  });
  $('tx-prev').addEventListener('click', () => {
    if (txPage > 0) {
      txPage--;
      renderTransactions();
    }
  });
  $('tx-next').addEventListener('click', () => {
    txPage++;
    renderTransactions();
  });

  $('query-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runQuery();
  });
  $('query').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      runQuery();
    }
  });

  $('toggle-source-mode').addEventListener('click', () => {
    if (sourceState?.editable && !$('source-editor').hidden) {
      sourceState.memoryFiles[sourceState.entry] = $('source-editor').value;
    }
    editorShowsLines = !editorShowsLines;
    renderSourcePane();
  });
  $('format-btn').addEventListener('click', async () => {
    if (!sourceState?.editable) return;
    const text = $('source-editor').value;
    try {
      const formatted = await format(text);
      $('source-editor').value = formatted;
      sourceState.memoryFiles[sourceState.entry] = formatted;
      setStatus('Formatted with WASM formatter.');
    } catch (error) {
      setStatus(`Format failed: ${error.message}`);
    }
  });
  $('apply-btn').addEventListener('click', async () => {
    if (!sourceState?.editable) return;
    sourceState.memoryFiles[sourceState.entry] = encoder.encode($('source-editor').value);
    editorShowsLines = false;
    await loadCurrentSource(true);
  });
  $('download-btn').addEventListener('click', () => {
    if (!sourceState?.editable) return;
    const name = sourceState.entry.split('/').pop() || 'ledger.bean';
    const blob = new Blob([$('source-editor').value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Global drag-and-drop for .bean, .zip, or folders.
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    $('drop-overlay').hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('drop-overlay').hidden = true;
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').hidden = true;
    try {
      const dropped = await fromDataTransfer(e.dataTransfer);
      if (!dropped) return;
      if (dropped.kind === 'directory') await openDirectoryHandle(dropped.handle);
      else if (dropped.kind === 'memory') await openMemoryRepo(dropped.files, dropped.label);
      else if (dropped.kind === 'zip') await openZipFile(dropped.file);
      else if (dropped.kind === 'single') await openSingleFileObj(dropped.file);
      else if (dropped.kind === 'filelist') await openFileListObj(dropped.files);
    } catch (error) {
      setStatus(`Failed to open dropped item: ${error.message}`);
    }
  });
}

initTheme();
wirePresets();
wireControls();
