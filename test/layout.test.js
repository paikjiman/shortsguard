import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inspectAss } from '../src/layout.js';

const example = readFileSync(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const header = example.slice(0, example.indexOf('Dialogue:'));
const cue = String.raw`Dialogue: 0,0:00:00.00,0:00:01.00,Caption,,0,0,0,,{\an2\pos(540,1650)}Hello, 안녕!\N🌎`;
const source = header + cue;

test('only Y and event MarginV change; re-check is stable', () => {
  const { report, corrected } = inspectAss(example);
  assert.equal(report.checked, 3);
  assert.deepEqual(report.findings.map(issue => [issue.line, issue.field, issue.from, issue.to]), [
    [14, 'posY', 1650, 1370], [16, 'marginV', 0, 550]
  ]);
  assert.equal(corrected, example.replace('540,1650', '540,1370').replace('0,,And now', '550,,And now'));
  assert.equal(inspectAss(corrected).corrected, corrected);
  assert.equal(inspectAss(corrected).report.findings.length, 0);
});

test('BOM, mixed line endings, whitespace, X and literal text survive', () => {
  const input = '\uFEFF' + source.replaceAll('\n', '\r\n').replace('540,1650', '532.50, 1650.9 ')
    + '\n; Dialogue: \\pos(540,1650)\r';
  assert.equal(inspectAss(input).corrected, input.replace('1650.9', '1370'));
  const literal = source.replace('{\\an2\\pos(540,1650)}', '\\pos(540,1650)');
  assert.equal(inspectAss(literal).corrected, literal.replace('0,,\\pos', '550,,\\pos'));
});

test('scale the budget for 720p and configurable bottom area', () => {
  const input = source.replace('1080', '720').replace('1920', '1280').replace('540,1650', '360,1100');
  const { corrected, report } = inspectAss(input);
  assert.equal(report.limit, 960);
  assert.equal(corrected, input.replace('360,1100', '360,913'));
  assert.equal(inspectAss(input, { bottom: 10 }).corrected, input);
});

test('an explicit position overrides even a large inherited style margin', () => {
  const input = source.replace(',40,40,90,', ',40,40,750,');
  assert.equal(inspectAss(input).corrected, input.replace('1650', '1370'));
  const unpositioned = input.replace('{\\an2\\pos(540,1650)}', '');
  assert.equal(inspectAss(unpositioned).corrected, unpositioned);
});

test('account for multi-line style alignment and inline scale transforms', () => {
  const input = source.replace('\\an2', '').replace(',2,40,40,90,', ',8,40,40,90,')
    .replace('}Hello', '\\t(0,200,\\fscy150)}Hello');
  assert.equal(inspectAss(input).corrected, input.replace('1650', '1188'));
  assert.equal(inspectAss(source.replace('\\an2', '\\an5')).report.findings[0].to, 1348);
});

test('only adjust selected styles and layers, including inherited margins', () => {
  const custom = source.replaceAll('Caption', 'DialogueText').replace('Dialogue: 0', 'Dialogue: 3');
  assert.throws(() => inspectAss(custom), /No matching/);
  assert.throws(() => inspectAss(custom, { styles: ['DialogueText'], layer: 1 }), /No matching/);
  const input = custom + '\n' + cue;
  const result = inspectAss(input, { styles: ['DialogueText'], layer: 3 });
  assert.equal(result.report.skipped, 1);
  assert.equal(result.corrected, input.replace('1650', '1370'));
  const margin = source.replace('{\\an2\\pos(540,1650)}', '').replace('0,,Hello', ' 0090 ,,Hello');
  assert.equal(inspectAss(margin).corrected, margin.replace(' 0090 ', ' 550 '));
});

test('short duration does not mask position issues; 300ms is accepted', () => {
  const short = source.replace('01.00', '00.27');
  const result = inspectAss(short);
  assert.deepEqual(result.report.findings.map(issue => issue.code), ['short-duration', 'bottom-overlap']);
  assert.equal(result.corrected, null);
  assert.equal(inspectAss(short, { minMs: 0 }).corrected, short.replace('1650', '1370'));
  assert(inspectAss(short.replace('00.27', '00.30')).corrected);
  assert.equal(inspectAss(short.replace('00.27', '00.00'), { minMs: 0 }).corrected, null);
});

test('reject new potential collisions even when cues are not in time order', () => {
  const early = cue.replace('1650', '1330');
  const later = cue.replace('00.00', '00.40');
  const result = inspectAss(header + later + '\n' + early);
  assert.equal(result.corrected, null);
  assert.equal(result.report.findings[0].code, 'possible-collision');
  const adjacent = early.replace('01.00', '00.40');
  assert(inspectAss(header + later + '\n' + adjacent).corrected);
  assert(inspectAss(header + cue + '\n' + cue.replace('Dialogue: 0', 'Dialogue: 1')).corrected);
});

test('never partially fix a file that requires manual intervention', () => {
  for (const tags of [
    '\\move(530,1100,540,1200)', '\\an5', '\\p1', '\\clip(1,1,2,2)', '\\rDefault',
    '\\pos(0,55)\\pos(0,88)', '\\pos(100,NaN)', '\\t(\\pos(500,1650))', '\\frz15',
    '\\an12', '\\fs+7', '\\pos(100,20)', '\\an8\\fs900\\pos(540,1700)'
  ]) {
    const variant = cue.replace('\\an2\\pos(540,1650)', tags);
    assert.equal(inspectAss(header + cue + '\n' + variant).corrected, null, tags);
  }
});

test('missing styles and malformed timestamps fail closed', () => {
  const unknown = source.replace('Style: Caption', 'Style: missing');
  assert.equal(inspectAss(unknown).report.findings[0].code, 'missing-style');
  assert.equal(inspectAss(source.replace('01.00', '60.00')).report.findings[0].code, 'invalid-time');
});

test('legacy alignment and zero-padded drawing modes require manual review', () => {
  for (const tags of ['\\a 6\\fs180', '\\a06', '\\an8\\p01', '\\an8\\p 002', '\\p+1']) {
    const input = source.replace('\\an2', tags);
    const { report, corrected } = inspectAss(input);
    assert.equal(report.findings[0]?.code, 'unsupported', tags);
    assert.equal(corrected, null);
  }
  const text = source.replace('\\an2', '\\an2\\p0\\alpha&H00&');
  assert.equal(inspectAss(text).corrected, text.replace('1650', '1370'));
});

test('reject invalid or ambiguous ASS documents and settings', () => {
  for (const invalid of [
    '', header, source.replace('1080', '1920'), source.replace('1080', 'bad'),
    source.replace('PlayResX:', 'PlayResX: 720\nPlayResX:'), source.replace('v4.00+', 'v4.00'),
    source.replace('Start, End', 'End, Start'), source.replace('Arial,64', 'Arial,'),
    source.replace('Dialogue: 0', 'Dialogue: invalid'), header + 'Dialogue: invalid',
    source + '\0'
  ]) assert.throws(() => inspectAss(invalid));
  for (const bottom of [NaN, -1, 100, Infinity]) assert.throws(() => inspectAss(source, { bottom }));
  assert.throws(() => inspectAss(source, { minMs: -1 }));
});
