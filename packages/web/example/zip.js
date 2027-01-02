const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const MAX_COMMENT = 65535;
const DEFAULT_MAX_FILES = 2000;
const DEFAULT_MAX_FILE_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

const utf8 = new TextDecoder('utf-8', { fatal: false });

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected ArrayBuffer or Uint8Array');
}

function findEocd(bytes, view) {
  const minOffset = Math.max(0, bytes.length - 22 - MAX_COMMENT);
  for (let offset = bytes.length - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) !== EOCD_SIG) continue;
    const commentLen = view.getUint16(offset + 20, true);
    if (offset + 22 + commentLen === bytes.length) return offset;
  }
  throw new Error('Invalid ZIP archive: end of central directory record not found');
}

function normalizeEntryPath(rawName) {
  if (rawName.includes('\0')) throw new Error(`Invalid ZIP entry path: ${rawName}`);
  const slashed = rawName.replace(/\\/g, '/');
  if (/^[A-Za-z]:/.test(slashed)) throw new Error(`Unsafe ZIP entry path: ${rawName}`);
  const isDir = slashed.endsWith('/');
  const trimmed = slashed.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!trimmed) return { isDir: true, parts: [] };
  const parts = trimmed.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }
  }
  return { isDir, parts };
}

function isIgnoredParts(parts) {
  const last = parts[parts.length - 1];
  if (parts.some((p) => p === '__MACOSX' || p === '.git')) return true;
  if (last === '.DS_Store' || last.startsWith('._')) return true;
  return false;
}

async function inflateRawBounded(compressed, maxFileBytes, remainingTotalBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support DecompressionStream("deflate-raw")');
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxFileBytes) {
        await reader.cancel();
        throw new Error(`ZIP entry exceeds maximum file size (${maxFileBytes} bytes)`);
      }
      if (total > remainingTotalBytes) {
        await reader.cancel();
        throw new Error('ZIP archive exceeds maximum total uncompressed size');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function extractZip(input, options = {}) {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  const bytes = toUint8Array(input);
  if (bytes.length < 22) throw new Error('Invalid ZIP archive: file is too small');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocd(bytes, view);

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdDisk = view.getUint16(eocdOffset + 6, true);
  const diskEntries = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (
    diskNumber === 0xffff ||
    cdDisk === 0xffff ||
    diskEntries === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error('ZIP64 archives are not supported');
  }
  if (diskNumber !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error('Multi-disk ZIP archives are not supported');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory is out of bounds');
  }

  const rawFiles = [];
  const seen = new Set();
  let skipped = 0;
  let totalBytes = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== CD_SIG) {
      throw new Error('Invalid ZIP archive: corrupt central directory entry');
    }
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const extAttr = view.getUint32(pos + 38, true);
    const localOffset = view.getUint32(pos + 42, true);

    const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > bytes.length) {
      throw new Error('Invalid ZIP archive: truncated central directory entry');
    }
    const rawName = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos = headerEnd;

    const { isDir, parts } = normalizeEntryPath(rawName);
    const unixType = (extAttr >>> 16) & 0o170000;
    const isSymlink = unixType === 0o120000;

    if (isDir || !parts.length || unixType === 0o040000) continue;
    if (isSymlink || isIgnoredParts(parts)) {
      skipped++;
      continue;
    }
    if ((flags & 1) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported: ${rawName}`);
    }
    if (rawFiles.length >= maxFiles) {
      throw new Error(`ZIP archive exceeds maximum file count (${maxFiles})`);
    }
    if (
      compSize === 0xffffffff ||
      uncompSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new Error(`ZIP64 entry is not supported: ${rawName}`);
    }
    if (uncompSize > maxFileBytes) {
      throw new Error(`ZIP entry exceeds maximum file size (${maxFileBytes} bytes): ${rawName}`);
    }
    if (totalBytes + uncompSize > maxTotalBytes) {
      throw new Error(`ZIP archive exceeds maximum total uncompressed size (${maxTotalBytes} bytes)`);
    }

    const relPath = parts.join('/');
    if (seen.has(relPath)) throw new Error(`Duplicate ZIP entry path: ${relPath}`);
    seen.add(relPath);

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LFH_SIG) {
      throw new Error(`Invalid ZIP archive: corrupt local header for ${rawName}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Invalid ZIP archive: truncated file data for ${rawName}`);
    }
    const compressed = bytes.subarray(dataStart, dataEnd);

    let data;
    if (method === 0) {
      if (compSize > maxFileBytes || totalBytes + compSize > maxTotalBytes) {
        throw new Error(`ZIP archive exceeds extraction size limit: ${rawName}`);
      }
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRawBounded(compressed, maxFileBytes, maxTotalBytes - totalBytes);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${rawName}`);
    }

    if (crc32(data) !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for ZIP entry: ${rawName}`);
    }

    totalBytes += data.byteLength;
    rawFiles.push({ parts, data });
  }

  let strippedRoot = null;
  if (rawFiles.length > 0 && rawFiles.every((f) => f.parts.length >= 2)) {
    const first = rawFiles[0].parts[0];
    if (rawFiles.every((f) => f.parts[0] === first)) {
      strippedRoot = first;
    }
  }

  const files = {};
  for (const entry of rawFiles) {
    const relParts = strippedRoot ? entry.parts.slice(1) : entry.parts;
    files['/' + relParts.join('/')] = entry.data;
  }

  return { files, strippedRoot, skipped };
}
