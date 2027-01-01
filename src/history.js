import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { appendFile, rename, writeFile } from 'node:fs/promises';

export const HISTORY_LIMIT = 5000;
const historyPath = base => new URL('data/history.jsonl', base);

export function validHistoryRecord(o) {
  return Boolean(o && Number.isFinite(o.price) && o.price > 0 &&
    /^[A-Z]{3}$/.test(o.origin) && /^[A-Z]{3}$/.test(o.destination) &&
    Number.isFinite(Date.parse(o.checkedAt)) && Number.isFinite(Date.parse(o.departure)));
}

export async function readHistory(path, { limit = HISTORY_LIMIT } = {}) {
  const records = [];
  let skipped = 0, total = 0;
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let raw;
      try { raw = JSON.parse(line); } catch { skipped++; continue; }
      if (!validHistoryRecord(raw)) { skipped++; continue; }
      records.push(raw);
      total++;
      if (records.length > limit) records.shift();
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  } finally {
    lines.close();
    input.destroy();
  }
  return { records, skipped, truncated: total > limit };
}

export async function readHistoryRecords(base) {
  if (!base) return [];
  return (await readHistory(historyPath(base))).records;
}

export function appendQuote(base, record) {
  return appendFile(historyPath(base), JSON.stringify(record) + '\n');
}

export function prepareHistoryRestore(items) {
  const records = items.slice(-HISTORY_LIMIT).filter(validHistoryRecord);
  return { records, contents: records.map(o => JSON.stringify(o) + '\n').join('') };
}

export async function restoreHistory(base, items) {
  const { records, contents } = prepareHistoryRestore(items);
  const path = historyPath(base);
  const temp = new URL(path.href + '.' + process.pid + '.tmp');
  await writeFile(temp, contents);
  await rename(temp, path);
  return records.length;
}
