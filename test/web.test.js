import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { page } from '../scripts/build-web.js';
import { inspectAss } from '../src/layout.js';

const sample = await readFile(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const engine = page.match(/<script id="engine" type="text\/plain">([\s\S]+?)<\/script>/)[1];

function check(source, settings = {}) {
  let response;
  const self = { postMessage: message => { response = message; } };
  runInNewContext(engine, { self, TextDecoder });
  self.onmessage({ data: { source, settings } });
  return response;
}

test('standalone demo uses the bundled sample and the same fixes as the CLI', () => {
  const example = JSON.parse(page.match(/<script id="example" type="application\/json">([\s\S]+?)<\/script>/)[1]);
  assert.equal(example.source, sample);
  assert.equal(example.positions.length, 41);
  assert.doesNotMatch(page, /<script[^>]+src=|<link[^>]+href="https?:|url\(shore\.svg\)/);
  const source = '\uFEFF' + sample.replaceAll('\n', '\r\n');
  for (const bottom of [0, 10, 25, 40]) {
    const expected = inspectAss(source, { bottom });
    const result = check(Buffer.from(source), { bottom });
    assert.equal(result.report.count, expected.report.findings.length);
    assert.equal(result.corrected, result.report.count ? expected.corrected : null);
    assert.equal(example.positions[bottom], Number(expected.corrected.match(/\\pos\(\d+,(\d+)\)/)[1]) / 1920 * 100);
    if (result.corrected) assert.equal(check(result.corrected, { bottom }).report.count, 0);
  }
});

test('demo blocks partial fixes and refuses malformed files', () => {
  const short = sample.replace('02.00', '00.20');
  assert.equal(check(short).corrected, null);
  assert.equal(check(short).report.findings[0].code, 'short-duration');
  assert.ok(check(short, { minMs: 0 }).corrected);
  assert.equal(check(sample.replace('\\pos(540,1650)', '\\move(540,1650,200,400)')).corrected, null);
  assert.match(check(new Uint8Array([255])).error, /UTF-8/);
  assert.match(check('not an ASS file').error, /portrait/);
});

test('browser auto-discovers custom styles and returns preview text separately from reports', () => {
  const custom = sample.replaceAll('Caption', 'Main').replace('540,1650', '420,1650');
  const { previews, report, corrected } = check(custom);
  assert.equal(report.checked, 3);
  assert.equal(report.styles[0].name, 'Main');
  assert.equal(previews[0].text, "Look down,\nthere's a tiny crab!");
  assert.equal(previews[0].anchorX, 420);
  assert.equal(previews[0].target, 1370);
  assert.equal(previews[1].alignment, 5);
  assert.equal(previews[1].target, previews[1].anchor);
  assert.equal(previews[2].anchor, 1830);
  assert.equal(previews[2].target, 1370);
  assert(!JSON.stringify(report).includes('tiny crab'));
  assert.equal(check(corrected).report.count, 0);
});

test('browser marks blocked right-side and moving captions without suggesting an applied fix', () => {
  const blocked = check(sample.replace('540,1650', '960,1650'), { platform: 'tiktok' });
  assert.equal(blocked.report.findings[0].code, 'right-overlap');
  assert.equal(blocked.corrected, null);
  assert.equal(blocked.previews[0].target, 1650);
  const moving = check(sample.replace('\\pos(540,1650)', '\\move(100,100,540,1650)'));
  assert.equal(moving.previews[0].anchor, undefined);
  assert.equal(moving.corrected, null);
});
