import { HISTORY_LIMIT } from './history.js';
import { readFile, writeFile, rename } from 'node:fs/promises';

export async function compactJsonlFile(fileUrl, { maxLines = 5000, maxAgeDays = 180, dateField = 'checkedAt', now = new Date() } = {}) {
  let raw;
  try {
    raw = await readFile(fileUrl, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { pruned: 0, kept: 0, skipped: true };
    throw err;
  }
  const lines = raw.split(/\r?\n/).filter(l => l.trim());
  const cutoffMs = maxAgeDays > 0 ? now.getTime() - maxAgeDays * 86400000 : 0;
  const kept = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (cutoffMs > 0 && dateField && typeof obj?.[dateField] === 'string') {
        const ts = Date.parse(obj[dateField]);
        if (Number.isFinite(ts) && ts < cutoffMs) continue;
      }
      kept.push(line);
    } catch {
      // Drop malformed truncated lines during compaction
    }
  }
  const finalLines = kept.length > maxLines ? kept.slice(-maxLines) : kept;
  const pruned = lines.length - finalLines.length;
  if (pruned <= 0) return { pruned: 0, kept: finalLines.length, skipped: false };

  const tmpUrl = new URL(`${fileUrl.href}.${process.pid}.compact.tmp`);
  const content = finalLines.length ? finalLines.join('\n') + '\n' : '';
  await writeFile(tmpUrl, content, 'utf8');
  await rename(tmpUrl, fileUrl);
  return { pruned, kept: finalLines.length, skipped: false };
}

export async function rotateDataLogs(base, { now = new Date() } = {}) {
  const results = {};
  const specs = [
    ['history', 'data/history.jsonl', { maxLines: HISTORY_LIMIT, maxAgeDays: 180, dateField: 'checkedAt' }],
    ['sentAlerts', 'data/sent-alerts.jsonl', { maxLines: 500, maxAgeDays: 180, dateField: 'sentAt' }],
    ['calendar', 'data/calendar.jsonl', { maxLines: 1000, maxAgeDays: 90, dateField: 'checkedAt' }]
  ];
  for (const [key, rel, opts] of specs) {
    try {
      results[key] = await compactJsonlFile(new URL(rel, base), { ...opts, now });
    } catch {
      results[key] = { pruned: 0, kept: 0, error: true };
    }
  }
  return results;
}
