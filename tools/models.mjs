/**
 * `npm run models:check` — is every model in `public/models/catalogue.json` still there,
 * still downloadable, and still the one described?
 *
 * A catalogue of download links rots quietly: a model is deleted, made view-only, or the
 * licence changes. This asks the Sketchfab API about each entry and prints a table, so a
 * dead link is found here rather than by the owner halfway through a download.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const catalogueFile = path.join(here, '..', 'public', 'models', 'catalogue.json');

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
process.exitCode = problems === 0 ? 0 : 1;
