import { appendFile, glob, lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { inspect } from '../src/index.js';

function numeric(name) {
  const value = process.env[`INPUT_${name}`]?.trim();
  if (!value) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw Error(`Invalid input: ${name}.`);
  return Number(value);
}

function safeLabel(value) {
  return value.replace(/[\p{C}\p{Zl}\p{Zp}%:#]/gu, '_');
}

async function run() {
  const pattern = process.env.INPUT_INPUT?.trim();
  if (!pattern || !/\.ass$/i.test(pattern) || pattern.startsWith('/') ||
      pattern.split('/').includes('..') || /[\\:\x00-\x1f{}[\]()!]/.test(pattern)) {
    throw Error('Use a workspace-relative .ass path or glob such as subtitles/*.ass.');
  }
  const root = await realpath(process.env.GITHUB_WORKSPACE);
  const options = {
    styles: 'all',
    platform: process.env.INPUT_PLATFORM?.trim() || 'generic',
    bottom: numeric('BOTTOM'),
    right: numeric('RIGHT'),
    minMs: numeric('MIN-MS')
  };
  const counts = { files: 0, checked: 0, findings: 0 };
  let failed = false;
  for await (const name of glob(pattern, { cwd: root })) {
    const label = safeLabel(name);
    const path = resolve(root, name);
    const local = relative(root, await realpath(path));
    if (!local || isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`) || !(await lstat(path)).isFile()) {
      throw Error('Expected a regular ASS file inside the workspace.');
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path));
      const { report } = inspect(text, options);
      counts.files++;
      counts.checked += report.checked;
      counts.findings += report.findings.length;
      console.log(`${label}: ${report.checked} checked, ${report.skipped} skipped, ${report.findings.length} findings`);
      for (const finding of report.findings.slice(0, 20)) {
        console.log(`  Line ${finding.line}: ${finding.code}`);
      }
      if (report.skipped) failed = true;
    } catch (error) {
      console.error(`${label}: ${safeLabel(error.message)}`);
      failed = true;
    }
  }
  if (!counts.files && !failed) throw Error('No ASS files matched the input.');
  if (process.env.GITHUB_OUTPUT) {
    const output = Object.entries(counts).map(([key, value]) => `${key}=${value}\n`).join('');
    await appendFile(process.env.GITHUB_OUTPUT, output);
  }
  if (failed || counts.findings) process.exitCode = 1;
}

run().catch(error => {
  console.error(`ShortsGuard: ${safeLabel(error.message)}`);
  process.exitCode = 1;
});
