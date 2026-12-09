#!/usr/bin/env node
/**
 * Rebuild this repo's working tree from every Copilot session log that wrote to it.
 *
 *   node tools/restore.mjs survey       what is in the logs, per file, no writes
 *   node tools/restore.mjs write        replay the union in timestamp order
 *
 * The reset at 2026-12-09 10:48 reverted every tracked file; the writes that built them are spread
 * across the main session and the subagent sessions it spawned, so the replay is the union of all
 * of them in timestamp order. Anchors are matched with newlines normalised, because the working
 * tree is CRLF and the model wrote LF.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const BASE = 'c:/Users/arkad/.copilot/session-state';
const ROOT = 'C:/Users/arkad/Repo_AI/SpaceEmpire/';
const mode = process.argv[2] ?? 'survey';

const folders = fs.readdirSync(BASE, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.includes('-'))
  .map((entry) => path.join(BASE, entry.name, 'events.jsonl'))
  .filter((file) => fs.existsSync(file));

const calls = [];
let scanned = 0;
const readLines = (file) => new Promise((resolve) => {
  const out = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.includes('SpaceEmpire')) return;
    if (!line.includes('tool.execution_start')) return;
    let o; try { o = JSON.parse(line); } catch { return; }
    if (o.type !== 'tool.execution_start') return;
    const name = o.data?.toolName;
    if (name !== 'edit' && name !== 'create') return;
    const a = o.data.arguments || {};
    const target = String(a.path || a.filePath || '');
    if (!/Repo_AI[\\/]SpaceEmpire[\\/]/i.test(target)) return;
    out.push({
      ts: o.timestamp,
      session: path.basename(path.dirname(file)),
      name,
      file: target.replace(/^.*Repo_AI[\\/]SpaceEmpire[\\/]/i, '').replaceAll('\\', '/'),
      oldStr: a.old_str,
      newStr: a.new_str,
      text: a.file_text,
    });
  });
  rl.on('close', () => resolve(out));
});

for (const file of folders) {
  scanned += 1;
  calls.push(...(await readLines(file)));
}
calls.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));

// The reset reverted **tracked** files only; the untracked survivors already hold their final text,
// so a replay must not touch them a second time.
import { execFileSync } from 'node:child_process';
const tracked = new Set(execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').map((line) => line.trim()).filter(Boolean));
// Writes older than the HEAD commit are already baked into HEAD; replaying them would miss or,
// worse, apply twice. The cut is the commit's own time.
const SINCE = process.argv.find((arg) => arg.startsWith('--since='))?.slice(8)
  ?? execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: ROOT, encoding: 'utf8' }).trim();
console.log(`replaying writes after ${SINCE} (the HEAD commit)\n`);
const replayable = calls.filter((call) => tracked.has(call.file) && call.ts > SINCE
  // Committed in HEAD by the concurrent planet session on 2026-12-09: not ours to rewrite.
  && call.file !== 'public/model-compare.html');
const skipped = calls.length - replayable.length;

const byFile = new Map();
for (const call of replayable) {
  const row = byFile.get(call.file) ?? { calls: 0, first: call.ts, last: call.ts, sessions: new Set() };
  row.calls += 1;
  row.first = row.first < call.ts ? row.first : call.ts;
  row.last = row.last > call.ts ? row.last : call.ts;
  row.sessions.add(call.session);
  byFile.set(call.file, row);
}

console.log(`${scanned} session logs · ${calls.length} writes · ${replayable.length} to tracked files (${skipped} to untracked survivors, skipped) · ${byFile.size} files\n`);
for (const [file, row] of [...byFile].sort((a, b) => b[1].calls - a[1].calls).slice(0, 20)) {
  console.log(`  ${String(row.calls).padStart(3)} writes  ${String(row.sessions.size).padStart(2)} sessions  ${row.first.slice(5, 16)} → ${row.last.slice(5, 16)}  ${file}`);
}

if (mode !== 'write') process.exit(0);

// Replay: the state is the file's current bytes, normalised to LF for matching.
const state = new Map();
const load = (file) => {
  if (!state.has(file)) {
    const full = ROOT + file;
    const raw = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
    state.set(file, { text: raw.replaceAll('\r\n', '\n'), crlf: raw.includes('\r\n') });
  }
  return state.get(file);
};

const misses = [];
for (const call of replayable) {
  const entry = load(call.file);
  if (call.name === 'create') {
    if (entry.text.length) continue;            // already there: the surviving untracked file
    entry.text = (call.text ?? '').replaceAll('\r\n', '\n');
    continue;
  }
  const oldStr = (call.oldStr ?? '').replaceAll('\r\n', '\n');
  const at = entry.text.indexOf(oldStr);
  if (oldStr && at < 0) { misses.push({ file: call.file, ts: call.ts, why: 'anchor not found', head: oldStr.split('\n')[0].slice(0, 70) }); continue; }
  entry.text = entry.text.slice(0, at) + (call.newStr ?? '').replaceAll('\r\n', '\n') + entry.text.slice(at + oldStr.length);
}

let written = 0;
let bytes = 0;
for (const [file, entry] of state) {
  const out = entry.crlf ? entry.text.replaceAll('\n', '\r\n') : entry.text;
  fs.writeFileSync(ROOT + file, out);
  written += 1;
  bytes += out.length;
}
console.log(`\nwrote ${written} files (${Math.round(bytes / 1024)} KB) · ${misses.length} missed anchor(s)`);
for (const miss of misses.slice(0, 25)) console.log(`  ${miss.ts.slice(5, 16)} ${miss.file.padEnd(26)} ${miss.why}  "${miss.head}"`);
