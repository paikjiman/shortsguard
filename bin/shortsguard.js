#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { inspectAss } from '../src/layout.js';

const help = `ShortsGuard • check the lower edge of portrait ASS captions

  shortsguard check FILE.ass [MORE.ass ...] [options]
  shortsguard fix FILE.ass -o NEW.ass [options]

  --bottom PERCENT   Reserve the bottom of the frame (default 25)
  --min-ms NUMBER    Minimum caption duration in milliseconds (default 300)
  --style NAME       Select an exact style instead of the defaults. Repeatable.
  --layer NUMBER     Only process a specific layer
  --json             Print a JSON report without subtitle text
  -o, --out FILE     Write to a new file, never overwrite
  -h, --help         Show usage
  -v, --version      Show version

Exit 0 = clean or corrected, 1 = review needed, 2 = input or usage error.`;

function numeric(value, option, integer) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(number) ||
      (integer && !Number.isSafeInteger(number))) {
    throw Error(`Invalid value for ${option}.`);
  }
  return number;
}

function printReport(report) {
  if (report.error) {
    console.error(`${report.file ?? 'shortsguard'}: ${report.error}`);
    return;
  }
  const { file, checked, skipped, limit, height, findings, output } = report;
  console.log(`${file} • ${checked} checked, ${skipped} skipped, ${findings.length} findings • bottom limit ${limit}/${height}`);
  for (const issue of findings) {
    const description = issue.fixable
      ? `estimated bottom ${issue.estimatedBottom}, ${issue.field} ${issue.from} -> ${issue.to}`
      : issue.message;
    console.log(`  line ${issue.line} [${issue.start} - ${issue.end}] ${issue.style} ${issue.code}: ${description}`);
  }
  if (output) console.log(`  Wrote ${output} and verified the corrected layout.`);
  if (output === null) console.log('  No file written. Resolve the manual findings first.');
}

async function runFile(file, settings, out) {
  const bytes = await readFile(file);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const { report, corrected } = inspectAss(text, settings);
  const result = { file, ...report };
  if (out !== undefined) {
    result.output = null;
    if (corrected !== null) {
      const verified = inspectAss(corrected, settings);
      if (verified.report.findings.length || verified.corrected !== corrected) {
        throw Error('Correction did not pass a second inspection. No output written.');
      }
      try {
        await writeFile(out, corrected, { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') throw Error('Output already exists. Choose a new path.');
        throw error;
      }
      result.output = out;
    }
  }
  return result;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      out: { type: 'string', short: 'o' },
      json: { type: 'boolean' },
      style: { type: 'string', multiple: true },
      layer: { type: 'string' },
      bottom: { type: 'string' },
      'min-ms': { type: 'string' }
    }
  });
  if (values.help) return console.log(help);
  if (values.version) {
    const manifest = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    return console.log(JSON.parse(manifest).version);
  }
  const [command, ...files] = positionals;
  if (!['check', 'fix'].includes(command) || !files.length) {
    throw Error('Expected check or fix followed by an ASS file. See --help.');
  }
  if (command === 'fix' && (files.length !== 1 || !values.out)) {
    throw Error('Use fix with one input and -o NEW.ass.');
  }
  if (command === 'check' && values.out !== undefined) throw Error('check is read-only. Use fix with -o.');
  if (values.style?.some(name => !name.trim())) throw Error('Style names cannot be empty.');
  const settings = {
    styles: values.style,
    layer: numeric(values.layer, '--layer', true),
    bottom: numeric(values.bottom, '--bottom', false),
    minMs: numeric(values['min-ms'], '--min-ms', true)
  };
  const results = [];
  let status = 0;
  for (const file of files) {
    try {
      const result = await runFile(file, settings, values.out);
      results.push(result);
      if (result.findings.length && !result.output) status = Math.max(1, status);
    } catch (error) {
      results.push({ file, error: error.message });
      status = 2;
    }
  }
  if (values.json) console.log(JSON.stringify({ results }, null, 2));
  else results.forEach(printReport);
  process.exitCode = status;
}

main().catch(error => {
  if (process.argv.includes('--json')) console.log(JSON.stringify({ error: error.message }));
  else console.error(`shortsguard: ${error.message}`);
  process.exitCode = 2;
});
