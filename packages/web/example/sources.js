const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', '__MACOSX', '__pycache__']);
const PREFERRED_ROOT_NAMES = [
  'main.bean',
  'main.beancount',
  'ledger.bean',
  'ledger.beancount',
  'index.bean',
  'index.beancount',
  'beancount.bean',
  'beancount.beancount',
];
const MAX_DEFAULT_FILES = 2000;
const MAX_DEFAULT_TOTAL_BYTES = 64 * 1024 * 1024;
const INCLUDE_RE = /^\s*include\s+"/m;

export function isBeanFile(path) {
  return /\.(bean|beancount)$/i.test(path);
}

export function shouldSkipSegments(parts) {
  if (!parts.length) return true;
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  const last = parts[parts.length - 1];
  return last === '.DS_Store' || last.startsWith('._');
}

export function sanitizeSingleFilename(name) {
  const clean = name.replace(/\\/g, '/').split('/').pop() || 'ledger.bean';
  const safe = clean.replace(/[\0]/g, '');
  if (!safe || safe === '.' || safe === '..') return 'ledger.bean';
  return '/' + safe;
}

function depthOf(path) {
  return path.split('/').filter(Boolean).length;
}

function baseOf(path) {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1).toLowerCase() : path.toLowerCase();
}

export async function detectEntry(paths, readText) {
  const candidates = paths.filter(isBeanFile).sort((a, b) => {
    const da = depthOf(a);
    const db = depthOf(b);
    return da !== db ? da - db : a.localeCompare(b);
  });
  if (!candidates.length) return { entry: null, candidates: [] };

  for (const preferred of PREFERRED_ROOT_NAMES) {
    const hit = candidates.find((p) => depthOf(p) === 1 && baseOf(p) === preferred);
    if (hit) {
      return {
        entry: hit,
        candidates: [hit, ...candidates.filter((p) => p !== hit)],
      };
    }
  }

  let includeHit = null;
  if (readText) {
    const probe = candidates.slice(0, 20);
    for (const path of probe) {
      try {
        const text = await readText(path);
        if (INCLUDE_RE.test(text)) {
          includeHit = path;
          break;
        }
      } catch {
        // Ignore unreadable probes during entry heuristic.
      }
    }
  }

  const entry = includeHit || candidates[0];
  return {
    entry,
    candidates: [entry, ...candidates.filter((p) => p !== entry)],
  };
}

export async function listDirectoryHandle(root, maxFiles = MAX_DEFAULT_FILES) {
  const paths = [];
  let truncated = false;

  async function walk(handle, prefix) {
    for await (const [name, child] of handle.entries()) {
      if (paths.length >= maxFiles) {
        truncated = true;
        return;
      }
      if (child.kind === 'directory') {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
        await walk(child, `${prefix}/${name}`);
      } else {
        if (name === '.DS_Store' || name.startsWith('._')) continue;
        paths.push(`${prefix}/${name}`);
      }
    }
  }

  await walk(root, '');
  paths.sort();
  return { paths, truncated };
}

export async function fromFileList(fileList, maxFiles = MAX_DEFAULT_FILES) {
  const raw = [];
  let totalBytes = 0;
  let skipped = 0;

  for (const file of Array.from(fileList)) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = rel.split('/').filter(Boolean);
    if (!parts.length || parts.some((p) => p === '.' || p === '..' || p.includes('\0'))) continue;
    if (shouldSkipSegments(parts)) {
      skipped++;
      continue;
    }
    if (raw.length >= maxFiles) {
      throw new Error(`Too many files selected (limit ${maxFiles})`);
    }
    if (totalBytes + file.size > MAX_DEFAULT_TOTAL_BYTES) {
      throw new Error(`Selected files exceed ${MAX_DEFAULT_TOTAL_BYTES} bytes`);
    }
    totalBytes += file.size;
    raw.push({ parts, file });
  }

  let strippedRoot = null;
  if (raw.length > 0 && raw.every((item) => item.parts.length >= 2)) {
    const first = raw[0].parts[0];
    if (raw.every((item) => item.parts[0] === first)) {
      strippedRoot = first;
    }
  }

  const files = {};
  for (const item of raw) {
    const relParts = strippedRoot ? item.parts.slice(1) : item.parts;
    const path = '/' + relParts.join('/');
    files[path] = new Uint8Array(await item.file.arrayBuffer());
  }

  return {
    files,
    paths: Object.keys(files).sort(),
    strippedRoot,
    skipped,
    label: strippedRoot || (raw.length === 1 ? raw[0].parts[0] : 'Selected files'),
  };
}

export async function fromSingleFile(file) {
  const entry = sanitizeSingleFilename(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    files: { [entry]: bytes },
    paths: [entry],
    entry,
    label: file.name,
    editable: true,
  };
}

async function readWebkitEntry(entry, prefix, out, limits) {
  if (limits.count >= limits.maxFiles) throw new Error(`Too many files dropped (limit ${limits.maxFiles})`);
  if (entry.isFile) {
    const parts = `${prefix}/${entry.name}`.split('/').filter(Boolean);
    if (shouldSkipSegments(parts)) return;
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    limits.bytes += file.size;
    if (limits.bytes > limits.maxBytes) {
      throw new Error(`Dropped files exceed ${limits.maxBytes} bytes`);
    }
    limits.count += 1;
    out['/' + parts.join('/')] = new Uint8Array(await file.arrayBuffer());
    return;
  }
  if (entry.isDirectory) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) return;
    const reader = entry.createReader();
    while (true) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) {
        await readWebkitEntry(child, `${prefix}/${entry.name}`, out, limits);
      }
    }
  }
}

export async function fromDataTransfer(dataTransfer) {
  // Snapshot files and entries synchronously before any await clears DataTransfer.
  const droppedFiles = Array.from(dataTransfer.files || []);
  const items = Array.from(dataTransfer.items || []);
  const firstEntry =
    items.length === 1 && typeof items[0].webkitGetAsEntry === 'function'
      ? items[0].webkitGetAsEntry()
      : null;
  const handlePromise =
    items.length === 1 && typeof items[0].getAsFileSystemHandle === 'function'
      ? items[0].getAsFileSystemHandle()
      : null;

  if (handlePromise) {
    try {
      const handle = await handlePromise;
      if (handle && handle.kind === 'directory') {
        return { kind: 'directory', handle, label: handle.name || 'Dropped folder' };
      }
    } catch {
      // Fall back to webkitGetAsEntry or DataTransfer.files.
    }
  }
  if (firstEntry && firstEntry.isDirectory) {
    const out = {};
    await readWebkitEntry(firstEntry, '', out, {
      count: 0,
      bytes: 0,
      maxFiles: MAX_DEFAULT_FILES,
      maxBytes: MAX_DEFAULT_TOTAL_BYTES,
    });
    const rawPaths = Object.keys(out).sort();
    const rootPrefix = `/${firstEntry.name}/`;
    const strip = rawPaths.length > 0 && rawPaths.every((p) => p.startsWith(rootPrefix));
    const files = {};
    for (const p of rawPaths) {
      files[strip ? p.slice(firstEntry.name.length + 1) : p] = out[p];
    }
    return {
      kind: 'memory',
      files,
      paths: Object.keys(files).sort(),
      label: firstEntry.name || 'Dropped folder',
    };
  }

  if (!droppedFiles.length) return null;
  if (droppedFiles.length === 1 && droppedFiles[0].name.toLowerCase().endsWith('.zip')) {
    return { kind: 'zip', file: droppedFiles[0] };
  }
  if (droppedFiles.length === 1) {
    return { kind: 'single', file: droppedFiles[0] };
  }
  return { kind: 'filelist', files: droppedFiles };
}
