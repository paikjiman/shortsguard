import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('../bin/shortsguard.js', import.meta.url));
const sample = fileURLToPath(new URL('../examples/vertical.ass', import.meta.url));
const text = readFileSync(sample, 'utf8');

function cli(...args) {
  return spawnSync(process.execPath, [command, ...args], { encoding: 'utf8' });
}

function workspace(context) {
  const directory = mkdtempSync(join(tmpdir(), 'shortsguard-cli-'));
  const input = join(directory, '원본 자막.ass');
  const output = join(directory, '검사 결과.ass');
  context.after(() => {
    for (const filename of [input, output]) if (existsSync(filename)) unlinkSync(filename);
    rmdirSync(directory);
  });
  return { input, output };
}

test('read-only batch check emits ordered JSON, no dialogue text, and error precedence', context => {
  const { input } = workspace(context);
  const check = cli('check', sample, '--json');
  assert.equal(check.status, 1);
  assert.equal(check.stdout.includes('tiny crab'), false);
  const batch = cli('check', input, sample, '--json');
  assert.equal(batch.status, 2);
  const { results } = JSON.parse(batch.stdout);
  assert.match(results[0].error, /ENOENT/);
  assert.equal(results[1].findings.length, 2);
  assert(!existsSync(input));
});

test('fix creates a new UTF-8 file, verifies it, and refuses overwrites', context => {
  const { input, output } = workspace(context);
  const original = '\uFEFF' + text.replaceAll('\n', '\r\n');
  writeFileSync(input, original);
  const fixed = cli('fix', input, '-o', output, '--json');
  assert.equal(fixed.status, 0, fixed.stderr + fixed.stdout);
  assert.equal(JSON.parse(fixed.stdout).results[0].output, output);
  assert.equal(cli('check', output).status, 0);
  assert.equal(cli('fix', input, '-o', output).status, 2);
  assert.equal(cli('fix', input, '-o', input).status, 2);
  assert.equal(readFileSync(input, 'utf8'), original);
  assert.equal(readFileSync(output, 'utf8'), original.replace('1650', '1370').replace('0,,And now', '550,,And now'));
});

test('invalid input, manual review or invalid options never create an output', context => {
  const { input, output } = workspace(context);
  writeFileSync(input, text.replace('02.00', '00.27'));
  assert.equal(cli('fix', input, '-o', output).status, 1);
  writeFileSync(input, Buffer.from([255, 254, 32, 0]));
  assert.equal(cli('fix', input, '-o', output).status, 2);
  assert.equal(cli('check', sample, '-o', output).status, 2);
  assert.equal(cli('fix', sample).status, 2);
  assert.equal(cli('fix', sample, '--bottom', '100', '-o', output).status, 2);
  assert.equal(cli('fix', sample, '--layer', 'bad', '-o', output).status, 2);
  assert(!existsSync(output));
});
