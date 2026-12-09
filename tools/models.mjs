/**
 * `npm run models:check` — is every model in `public/models/catalogue.json` still there,
 * still downloadable, and still the one described? And is no tracked file too large for
 * the remote that hosts this repository?
 *
 * A catalogue of download links rots quietly: a model is deleted, made view-only, or the
 * licence changes. This asks the Sketchfab API about each entry and prints a table, so a
 * dead link is found here rather than by the owner halfway through a download.
 *
 * The size pass is local and offline: GitHub refuses any blob over 100 MB in any commit,
 * so a tracked file at that size can never be pushed — measured 2026-12-09, when a 110 MB
 * planet set blocked the first push of this repository (the fix was a 23 MB re-encode plus
 * `git filter-repo`). This check names the file before it is committed, not after.
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..');
const catalogueFile = path.join(repoRoot, 'public', 'models', 'catalogue.json');
const BLOB_LIMIT = 100 * 1024 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const catalogue = JSON.parse(await readFile(catalogueFile, 'utf8'));

let problems = 0;
process.stdout.write(`${catalogue.models.length} models to check\n\n`);

for (const entry of catalogue.models) {
  let answer;
  try {
    const response = await fetch(`https://api.sketchfab.com/v3/models/${entry.uid}`, {
      signal: AbortSignal.timeout(15000),
    });
    answer = response.ok ? await response.json() : { status: response.status };
  } catch (error) {
    answer = { status: error?.message ?? 'network error' };
  }
  await sleep(120); // the public API is not fast and does not like bursts

  const issues = [];
  if (!answer?.name) issues.push(`no answer (${answer?.status ?? 'unknown'})`);
  else {
    if (answer.name !== entry.name) issues.push(`name is now "${answer.name}"`);
    if (answer.isDownloadable !== true) issues.push('no longer downloadable');
    if (answer.license?.label && answer.license.label !== entry.licence) issues.push(`licence is now ${answer.license.label}`);
    if (answer.user?.displayName && answer.user.displayName !== entry.author) issues.push(`author is now ${answer.user.displayName}`);
    if (typeof answer.faceCount === 'number' && answer.faceCount !== entry.faces) issues.push(`faces ${entry.faces} → ${answer.faceCount}`);
  }
  if (issues.length) problems += 1;
  const mark = issues.length ? 'BAD ' : 'ok  ';
  process.stdout.write(`${mark}${entry.role.padEnd(8)} ${entry.name.slice(0, 42).padEnd(44)}${issues.length ? issues.join('; ') : entry.viewer}\n`);
}

process.stdout.write(`\n${problems === 0 ? 'every model is still downloadable' : `${problems} model(s) need attention`}\n`);

/** Tracked files at or above GitHub's per-blob ceiling, read from git so ignored assets never count. */
function oversizedTrackedFiles() {
  let listing;
  try {
    listing = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], { encoding: 'utf8' });
  } catch (error) {
    process.stdout.write(`size pass skipped: git is not available (${error?.message ?? 'unknown'})\n`);
    return [];
  }
  const found = [];
  for (const relative of listing.split('\0')) {
    if (!relative) continue;
    let size;
    try {
      size = statSync(path.join(repoRoot, relative)).size;
    } catch {
      continue;
    }
    if (size >= BLOB_LIMIT) found.push({ relative, size });
  }
  return found;
}

const oversized = oversizedTrackedFiles();
process.stdout.write(`size pass: ${oversized.length === 0 ? `every tracked file is under 100 MB` : `${oversized.length} tracked file(s) over 100 MB`}\n`);
for (const { relative, size } of oversized) {
  process.stdout.write(`BIG ${relative} — ${(size / 1048576).toFixed(1)} MB; GitHub refuses this blob, re-encode or keep it out of git\n`);
}
if (oversized.length) problems += oversized.length;

process.exitCode = problems === 0 ? 0 : 1;
