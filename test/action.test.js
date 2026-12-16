import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'shortsguard';

const action = fileURLToPath(new URL('../action/check.js', import.meta.url));
const source = readFileSync(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const clean = inspect(source, { autoFix: true }).corrected;

function workspace(context) {
  const root = mkdtempSync(join(tmpdir(), 'shortsguard-action-'));
  const output = join(root, 'outputs');
  context.after(() => {
    for (const file of readdirSync(root)) unlinkSync(join(root, file));
    rmdirSync(root);
  });
  function run(input, options = {}) {
    return spawnSync(process.execPath, [action], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env, GITHUB_WORKSPACE: root, GITHUB_OUTPUT: output,
        INPUT_INPUT: input, INPUT_PLATFORM: 'generic', INPUT_BOTTOM: '', INPUT_RIGHT: '',
        'INPUT_MIN-MS': '', ...options
      }
    });
  }
  return { root, output, run };
}

test('action checks a glob, counts custom styles and never writes captions or prints their text', context => {
  const { root, output, run } = workspace(context);
  const custom = source.replaceAll('Caption', 'Main');
  const input = join(root, '자막 1.ass');
  writeFileSync(input, custom);
  writeFileSync(join(root, 'clean.ass'), clean);
  const failure = run('*.ass', { INPUT_PLATFORM: 'youtube-shorts' });
  assert.equal(failure.status, 1);
  assert.match(failure.stdout, /bottom-overlap/);
  assert.doesNotMatch(failure.stdout + failure.stderr, /tiny crab/);
  assert.equal(readFileSync(input, 'utf8'), custom);
  assert.equal(readFileSync(output, 'utf8'), 'files=2\nchecked=6\nfindings=2\n');
  const success = run('clean.ass');
  assert.equal(success.status, 0, success.stderr);
  assert.equal(run('clean.ass', { INPUT_RIGHT: '30' }).status, 1);
});

test('action fails closed on missing, invalid and out-of-workspace inputs', context => {
  const { root, run } = workspace(context);
  writeFileSync(join(root, 'bad.ass'), 'not subtitles');
  for (const input of ['missing/*.ass', 'bad.ass', '../other.ass', '/tmp/test.ass', '*.txt']) {
    const failure = run(input);
    assert.equal(failure.status, 1);
    assert(failure.stderr.length > 0);
  }
});
