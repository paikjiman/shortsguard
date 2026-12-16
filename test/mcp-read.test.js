import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, link, symlink, unlink, rmdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const bin = fileURLToPath(new URL('../bin/shortsguard.js', import.meta.url));
const manifest = JSON.parse(await readFile(new URL('../server.json', import.meta.url), 'utf8'));
const packageInfo = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const example = await readFile(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const style = example.match(/^Style: Caption.*$/m)[0];
const source = example.replace(style, `${style}\n${style.replace('Caption', 'PrivateStyleXYZ')}`)
  .replace('02.00,Caption', '02.00,PrivateStyleXYZ')
  .replace('06.00,Caption', '06.00,PrivateStyleXYZ')
  .replace("Look down,\\Nthere's a tiny crab!", 'PrivateCaptionXYZ');
const event = source.match(/^Dialogue:.*$/m)[0];
const scriptHeader = source.slice(0, source.indexOf('Dialogue:'));
const videoName = '\uC601\uC0C1';
const relativeFile = `${videoName}/captions.ass`;
const timestamp = seconds => `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.00`;
const events = count => Array.from({ length: count }, (unused, index) => event
  .replace('0:00:00.00', timestamp(index * 2)).replace('0:00:02.00', timestamp(index * 2 + 2))).join('\n');

test('registry metadata matches the npm package and requires a project folder', () => {
  assert.equal(manifest.name, `io.github.paikjiman/${packageInfo.name}`);
  assert.equal(manifest.name, packageInfo.mcpName);
  assert.equal(manifest.version, packageInfo.version);
  assert.equal(manifest.packages.length, 1);
  const [entry] = manifest.packages;
  assert.equal(entry.registryType, 'npm');
  assert.equal(entry.identifier, packageInfo.name);
  assert.equal(entry.version, packageInfo.version);
  assert.equal(entry.runtimeHint, 'npx');
  assert.equal(entry.transport.type, 'stdio');
  assert.equal(entry.packageArguments.length, 2);
  const [command, folder] = entry.packageArguments;
  assert.deepEqual(command, { type: 'positional', value: 'mcp', isRequired: true });
  assert.equal(folder.type, 'named');
  assert.equal(folder.name, '--root');
  assert.equal(folder.isRequired, true);
  assert.equal(folder.format, 'filepath');
  assert.equal(folder.value, undefined);
  assert.equal(folder.default, undefined);
});

test('read-only MCP validates inputs and limits disclosure', async context => {
  const root = await mkdtemp(path.join(tmpdir(), 'shortsguard-mcp-'));
  const video = path.join(root, videoName);
  const junction = path.join(root, 'linked');
  let linked = false;
  let client;
  context.after(async () => {
    try { await client?.close(); } finally {
      assert.equal(path.dirname(root), path.resolve(tmpdir()));
      assert.match(path.basename(root), /^shortsguard-mcp-/);
      if (linked) await (process.platform === 'win32' ? rmdir(junction) : unlink(junction));
      await rm(root, { recursive: true, force: true });
    }
  });
  await mkdir(video);
  await writeFile(path.join(video, 'captions.ass'), source);
  await writeFile(path.join(video, 'bad-time.ass'), source.replace('0:00:00.00', 'PrivateTimeXYZ'));
  await writeFile(path.join(video, 'overlay.ass'), source.replace('\\an2', '\\an2\\p01'));
  await writeFile(path.join(video, 'bad-utf8.ass'), Buffer.from([0xff, 0xfe]));
  await writeFile(path.join(video, 'large.ass'), Buffer.alloc(2 * 1024 * 1024 + 1, 65));
  await writeFile(path.join(video, 'limit.ass'), source + '\n;' + 'a'.repeat(2 * 1024 * 1024 - Buffer.byteLength(source) - 2));
  await writeFile(path.join(video, 'many.ass'), scriptHeader + `${event}\n`.repeat(101));
  await writeFile(path.join(video, 'events-limit.ass'), scriptHeader + events(10000));
  await writeFile(path.join(video, 'events-over.ass'), scriptHeader + events(10001));
  const styles = count => source.replace(style, Array.from({ length: count }, (unused, index) => style.replace('Caption', `Style${index}`)).join('\n'))
    .replaceAll('Caption,,', 'Style0,,');
  await writeFile(path.join(video, 'styles-limit.ass'), styles(199));
  await writeFile(path.join(video, 'styles-over.ass'), styles(200));
  await symlink(video, junction, process.platform === 'win32' ? 'junction' : 'dir');
  linked = true;

  for (const rootArgs of [[], ['--root', '.'], ['--root', ''], ['--root', path.join(root, 'missing')],
    ['--root', path.join(video, 'captions.ass')]]) {
    const startup = spawnSync(process.execPath, [bin, 'mcp', ...rootArgs], { encoding: 'utf8', timeout: 5000 });
    assert.equal(startup.error, undefined, `startup did not terminate: ${JSON.stringify(rootArgs)}`);
    assert.notEqual(startup.status, 0, JSON.stringify(rootArgs));
  }
  client = new Client({ name: 'test', version: '1.0.0' });
  const [command, folder] = manifest.packages[0].packageArguments;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, command.value, folder.name, root] }));
  assert.equal(client.getServerVersion().version, manifest.version);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['check_captions']);
  assert.equal(tools[0].annotations?.readOnlyHint, true);
  const check = (args = {}) => client.callTool({ name: 'check_captions', arguments: {
    file: relativeFile, platform: 'youtube-shorts', ...args
  } });
  const privateCheck = (result, extra = []) => {
    const serialized = JSON.stringify(result);
    for (const value of ['PrivateCaptionXYZ', 'PrivateStyleXYZ', 'PrivateTimeXYZ', root, bin, ...extra]) {
      assert.equal(serialized.includes(JSON.stringify(value).slice(1, -1)), false, `exposed ${value}`);
    }
  };
  const result = await check();
  assert.notEqual(result.isError, true);
  privateCheck(result, [relativeFile]);
  const report = result.structuredContent;
  assert.deepEqual(Object.keys(report).sort(), ['checked', 'findingCount', 'findings', 'skipped', 'status']);
  assert.equal(report.status, 'issues');
  assert.equal(report.checked, 3);
  assert.equal(report.skipped, 0);
  assert.equal(report.findingCount, 2);
  const firstLine = source.slice(0, source.indexOf('Dialogue:')).split('\n').length;
  assert.deepEqual(report.findings, [
    { line: firstLine, code: 'bottom-overlap', startMs: 0, endMs: 2000, field: 'posY', from: 1650, to: 1370 },
    { line: firstLine + 2, code: 'bottom-overlap', startMs: 4000, endMs: 6000, field: 'marginV', from: 0, to: 550 }
  ]);
  const clean = await check({ bottom: 0, right: 0, minMs: 0 });
  assert.notEqual(clean.isError, true);
  assert.equal(clean.structuredContent.status, 'clean');
  assert.equal(clean.structuredContent.findingCount, 0);
  privateCheck(clean, [relativeFile]);
  const review = await check({ file: `${videoName}/bad-time.ass` });
  assert.notEqual(review.isError, true);
  assert.equal(review.structuredContent.status, 'review');
  const invalidTime = review.structuredContent.findings.find(finding => finding.code === 'invalid-time');
  assert.ok(invalidTime);
  assert.equal(invalidTime.startMs, null);
  assert.equal(invalidTime.endMs, 2000);
  privateCheck(review, [`${videoName}/bad-time.ass`]);
  const overlay = await check({ file: `${videoName}/overlay.ass` });
  assert.equal(overlay.structuredContent.status, 'review');
  assert.match(overlay.content[0].text, /ASS vector drawing/);
  privateCheck(overlay, [`${videoName}/overlay.ass`]);
  const thresholds = await check({ right: 95, minMs: 2100 });
  assert.match(thresholds.content[0].text, /Estimated right edge \d+ exceeds 54 of 1080/);
  assert.match(thresholds.content[0].text, /2000 ms is below 2100 ms/);
  privateCheck(thresholds, [relativeFile]);
  const many = await check({ file: `${videoName}/many.ass` });
  assert.notEqual(many.isError, true);
  assert.equal(many.structuredContent.findingCount, 101);
  assert.equal(many.structuredContent.findings.length, 100);
  privateCheck(many, [`${videoName}/many.ass`]);
  for (const filename of ['limit.ass', 'events-limit.ass', 'styles-limit.ass']) {
    const valid = await check({ file: `${videoName}/${filename}` });
    assert.notEqual(valid.isError, true, filename);
    privateCheck(valid, [`${videoName}/${filename}`]);
  }
  for (const args of [
    { platform: 'PrivateTimeXYZ' }, { bottom: 100 }, { right: -1 }, { minMs: -1 },
    { unknown: 'PrivateTimeXYZ' }, { approved: true }, { file: 42 }, { platform: 42 },
    { bottom: '25' }, { right: null }, { minMs: 0.5 },
    { file: '../outside.ass' }, { file: path.join(video, 'captions.ass') },
    { file: `${videoName}\\captions.ass` }, { file: 'linked/captions.ass' },
    ...['large.ass', 'bad-utf8.ass', 'events-over.ass', 'styles-over.ass'].map(filename => ({ file: `${videoName}/${filename}` }))
  ]) {
    const error = await check(args);
    assert.equal(error.isError, true, JSON.stringify(args));
    privateCheck(error, typeof args.file === 'string' ? [args.file] : []);
  }
  await link(path.join(video, 'captions.ass'), path.join(video, 'hardlink.ass'));
  const hardlink = await check({ file: `${videoName}/hardlink.ass` });
  assert.equal(hardlink.isError, true);
  privateCheck(hardlink, [`${videoName}/hardlink.ass`]);
});
