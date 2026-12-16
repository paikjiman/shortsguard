import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspect, presets } from 'shortsguard';

const source = readFileSync(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const mixed = source.replace('Style: Caption', source.match(/^Style: Caption.*$/m)[0].replace('Caption', 'Main') + '\nStyle: Caption')
  .replace('02.00,Caption', '02.00,Main').replace('06.00,Caption', '06.00,Main');

test('public inspect is read-only by default and rechecks fixes for each platform', () => {
  assert.equal(inspect(source).corrected, null);
  for (const [platform, zones] of Object.entries(presets)) {
    const { report, corrected } = inspect(source, { platform, autoFix: true });
    assert.equal(report.platform, platform);
    assert.equal(report.limit, Math.floor(1920 * (100 - zones.bottom) / 100));
    assert.equal(report.rightLimit, Math.floor(1080 * (100 - zones.right) / 100));
    assert.equal(report.status, 'issues');
    assert.doesNotMatch(JSON.stringify(report), /tiny crab/);
    assert.equal(inspect(corrected, { platform }).report.status, 'clean');
    assert.equal(inspect(corrected, { platform, autoFix: true }).corrected, corrected);
  }
});

test('implicit style omissions cannot pass as a complete check or produce a corrected copy', () => {
  const { report, corrected } = inspect(mixed, { autoFix: true });
  assert.equal(report.checked, 1);
  assert.equal(report.skipped, 2);
  assert.equal(report.incomplete, true);
  assert.equal(report.status, 'partial');
  assert.equal(corrected, null);
  const all = inspect(mixed, { styles: 'all', autoFix: true });
  assert.equal(all.report.findings.length, 2);
  assert.equal(all.report.skipped, 0);
  assert.equal(inspect(all.corrected, { styles: 'all' }).report.status, 'clean');
  const selected = inspect(mixed, { styles: ['Main'], autoFix: true });
  assert.equal(selected.report.incomplete, false);
  assert.equal(selected.report.skipped, 1);
  assert.equal(selected.corrected, all.corrected);
});

test('right overlap requires manual review, never an X change or partial vertical output', () => {
  const input = source.replace('540,1650', '990,1650');
  const { report, corrected } = inspect(input, { platform: 'youtube-shorts', autoFix: true });
  assert.equal(report.status, 'review');
  assert.equal(report.findings[0].code, 'right-overlap');
  assert.equal(corrected, null);
  const override = inspect(input, { platform: 'youtube-shorts', right: 0, bottom: 25, autoFix: true });
  assert.match(override.corrected, /990,1370/);
  const wide = source.replace('\\an2', '\\an2\\fscx200');
  assert.equal(inspect(wide, { right: 10 }).report.findings[0].code, 'right-overlap');
});

test('right estimate honors event margins, alignment, CJK and explicit breaks', () => {
  const aligned = source.replace('0,,And now', '0,,{\\an3}And now');
  const rightHits = input => inspect(input, { right: 10 }).report.findings.filter(item => item.code === 'right-overlap');
  assert.equal(rightHits(aligned).length, 1);
  assert.equal(rightHits(aligned.replace('0,0,,{\\an3}', '160,0,,{\\an3}')).length, 0);
  const wide = source.replace('벌써 숨었어요!', '가'.repeat(16));
  assert.equal(rightHits(wide).length, 1);
  assert.equal(rightHits(wide.replace('가'.repeat(16), '가'.repeat(8) + '\\N' + '가'.repeat(8))).length, 0);
});

test('invalid API options fail rather than silently selecting another preset', () => {
  for (const options of [
    { platform: 'unknown' }, { platform: '__proto__' }, { right: 100 }, { right: -1 },
    { autoFix: 'false' }, { styles: 'Main' }, { layer: -1 }
  ]) assert.throws(() => inspect(source, options));
});
