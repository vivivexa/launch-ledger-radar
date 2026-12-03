// Launch Ledger — token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>),
// fits the Launch Ledger model in lib/model.ts at runtime, writes the ranked
// board to /output/board.json, copies dashboard/ and screenshots/ to /output,
// writes the dashboard dataset to /output/dashboard/data.js from the same
// board, and finishes with /output/dossier.json from the vendored make.fun
// library. Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launch ledger: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, data, report } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`launch ledger: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);

function copyFiles(from: string, to: string, skip: ReadonlySet<string> = new Set()): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.') || skip.has(name)) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    // Clear any stale destination first: a previous run's copies are
    // read-only (see below), and copyFileSync cannot overwrite those.
    rmSync(join(to, name), { force: true });
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

// The grader mounts the repository read-only (files 0444), and copyFileSync
// carries that mode into /output. Copying dashboard/data.js would therefore
// leave a read-only file that the write below cannot overwrite (EACCES as
// the grader user). Skip the copy instead: the dataset is regenerated from
// the board just fitted, so the write creates a fresh writable file with
// the same bytes. Removing any stale data.js first keeps that true even
// when /output is reused. The other dashboard files are only read
// afterwards, and board.json / dossier.json are fresh writes, so they
// need no such care.
const dashboardCopied = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'), new Set(['data.js']));
// The dataset ships inside dashboard/ so the dossier text carries the data
// behind every screenshot; this run rewrites it from the board just fitted.
rmSync(join(out, 'dashboard', 'data.js'), { force: true });
writeFileSync(join(out, 'dashboard', 'data.js'), dataScript(data), { mode: 0o644 });

const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`launch ledger: screenshots/ holds ${shots.length} images: hand in at least 3 (board, detail, filtered)\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`launch ledger: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4194304 } }));

const lanes = (report as { lanes: Record<string, number> }).lanes;
process.stdout.write(
  `launch ledger: ${snapshot.protocols.length} protocols, ${board.length} ranked (${lanes.watchlist} watchlist, ${lanes.early} early, ${lanes.offlist} off-list), ${lanes.live} live set aside, ${lanes.setAside} set aside\n` +
    `launch ledger: wrote board.json, dashboard/data.js, dashboard (${dashboardCopied.length + 1} files), screenshots (${shots.length} images), dossier.json\n`,
);
