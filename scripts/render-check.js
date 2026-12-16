import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, unlink, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectAss } from '../src/layout.js';

const sample = await readFile(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const [option, previewPath, ...extra] = process.argv.slice(2);
if (option !== undefined && (option !== '--preview' || !previewPath?.endsWith('.png') || extra.length)) {
  throw Error('Usage: node scripts/render-check.js [--preview NEW.png]');
}
const directory = await mkdtemp(join(tmpdir(), 'shortsguard-render-'));
const filenames = ['before.ass', 'after.ass'];

async function preview(source, corrected, limit) {
  const labels = ['BEFORE', 'AFTER'];
  const pictures = [source, corrected];
  const boundary = Math.round(limit * 0.5);
  for (const [index, name] of filenames.entries()) {
    const label = String.raw`Dialogue: 1,0:00:00.00,0:00:02.00,Caption,,0,0,0,,{\an7\pos(64,862)\fs46\fsp6\bord0\c&H${index ? 'BEE86E' : '8E96FF'}&}${labels[index]}`;
    const note = String.raw`Dialogue: 1,0:00:00.00,0:00:02.00,Caption,,0,0,0,,{\an7\pos(64,${limit + 26})\fs34\bord0\c&HACA4F9&}RESERVED  /  25%`;
    await writeFile(join(directory, name), `${pictures[index].trimEnd()}\n${label}\n${note}\n`);
  }
  const panel = `drawbox=y=${boundary}:w=iw:h=ih-${boundary}:c=0x462537:t=fill,` +
    `drawbox=y=${boundary}:w=iw:h=2:c=0xd3687b:t=fill`;
  const graph = `[0:v]${panel},split=2[left][right];` +
    '[left]ass=before.ass,crop=540:560:0:400,pad=544:560:0:0:0x0b1120[before];' +
    '[right]ass=after.ass,crop=540:560:0:400[after];[before][after]hstack';
  const png = execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=0x142337:s=540x960:d=1', '-filter_complex', graph,
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'
  ], { cwd: directory });
  await writeFile(previewPath, png, { flag: 'wx' });
}

function frames(filename, width, height) {
  const pixels = width * height;
  const data = execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=black:s=${width}x${height}:r=1/2:d=6`,
    '-vf', `ass=${filename}`, '-frames:v', '3', '-threads', '1',
    '-pix_fmt', 'gray', '-f', 'rawvideo', '-'
  ], { cwd: directory, maxBuffer: 4 * pixels });
  assert.equal(data.length, 3 * pixels);
  return [0, 1, 2].map(index => data.subarray(index * pixels, (index + 1) * pixels));
}

function bounds(frame, width) {
  const first = frame.findIndex(value => value > 32);
  const last = frame.findLastIndex(value => value > 32);
  assert(first >= 0 && last - first > width, 'No visible caption');
  return { top: Math.floor(first / width), bottom: Math.floor(last / width) };
}

async function checkRightEdge() {
  const width = 1080;
  for (const anchor of [540, 950]) {
    const source = sample.replace('\\pos(540,1650)', `\\pos(${anchor},1100)`)
      .replace("Look down,\\Nthere's a tiny crab!", 'Test');
    const { report } = inspectAss(source, { platform: 'youtube-shorts' });
    const flagged = report.findings.some(issue => issue.code === 'right-overlap' && issue.line === 14);
    await writeFile(join(directory, filenames[0]), source);
    const [frame] = frames(filenames[0], width, 1920);
    let edge = -1;
    for (let index = 0; index < frame.length; index++) {
      if (frame[index] > 32) edge = Math.max(edge, index % width);
    }
    assert(edge >= 0, 'No visible caption');
    assert.equal(flagged, anchor === 950);
    assert.equal(flagged, edge >= report.rightLimit);
    console.log(`1080x1920 anchor ${anchor}: rendered rightmost pixel ${edge}, limit ${report.rightLimit}`);
  }
}

try {
  for (const width of [1080, 720]) {
    const height = width * 16 / 9;
    const source = width === 1080 ? sample : sample
      .replace('PlayResX: 1080', 'PlayResX: 720').replace('PlayResY: 1920', 'PlayResY: 1280')
      .replace('540,1650', '360,1100').replace('540,980', '360,650').replace('Arial,64', 'Arial,42');
    const { report, corrected } = inspectAss(source);
    assert(corrected);
    await writeFile(join(directory, filenames[0]), source);
    await writeFile(join(directory, filenames[1]), corrected);
    const before = frames(filenames[0], width, height);
    const after = frames(filenames[1], width, height);
    for (const [index, frame] of after.entries()) {
      const original = bounds(before[index], width);
      const fixed = bounds(frame, width);
      assert(fixed.bottom < report.limit && fixed.top > 0);
      if (index === 1) {
        assert(frame.equals(before[index]), 'Already clear caption moved');
      } else {
        assert(original.bottom >= report.limit && fixed.bottom < original.bottom);
      }
      console.log(`${width}x${height} cue ${index + 1}: bottom ${original.bottom} -> ${fixed.bottom}, limit ${report.limit}`);
    }
    if (width === 1080 && previewPath) await preview(source, corrected, report.limit);
  }
  await checkRightEdge();
} finally {
  for (const file of filenames) {
    await unlink(join(directory, file)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  await rmdir(directory);
}
