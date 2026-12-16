import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { readCaption, workspace, writeCopy } from '../src/workspace.js';

const bin = fileURLToPath(new URL('../bin/shortsguard.js', import.meta.url));
const example = await readFile(new URL('../examples/vertical.ass', import.meta.url), 'utf8');
const source = '\uFEFF' + example.replace(/\r?\n/g, '\r\n');
const args = { file: 'drafts/자막 1.ass', platform: 'youtube-shorts' };
const request = { name: 'fix_captions', arguments: args };
const accept = { action: 'accept', content: { confirm: true } };
const modern = { pin: '2026-07-28' };

async function connect(context, mode, handler, manual = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'shortsguard-fix-'));
  const input = path.join(root, args.file);
  const output = path.join(root, 'drafts/자막 1.fixed.ass');
  const client = new Client({ name: 'test', version: '1.0.0' }, {
    versionNegotiation: { mode },
    capabilities: handler || manual ? { elicitation: { form: {} } } : {},
    inputRequired: { autoFulfill: !manual }
  });
  context.after(async () => {
    try {
      await client.close();
    } finally {
      assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
      assert.match(path.basename(root), /^shortsguard-fix-[a-z0-9]{6}$/i);
      await rm(root, { recursive: true, force: true });
    }
  });
  await mkdir(path.dirname(input));
  await writeFile(input, source);
  if (handler) client.setRequestHandler('elicitation/create', handler);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [bin, 'mcp', '--root', root, '--allow-write']
  }));
  return { root, client, input, output };
}

for (const mode of ['legacy', modern]) {
  const label = mode.pin ?? mode;
  test(`MCP ${label} requires explicit confirmation for each verified copy`, async context => {
    const forms = [];
    let answer;
    const { root, client, input, output } = await connect(context, mode, async message => {
      forms.push(message.params);
      return answer;
    });
    const { tools } = await client.listTools();
    assert.equal(tools.find(tool => tool.name === request.name).annotations.readOnlyHint, false);
    for (answer of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { confirm: false } }]) {
      const result = await client.callTool(request);
      assert.equal(result.isError, true);
      await assert.rejects(access(output), { code: 'ENOENT' });
      assert.equal(await readFile(input, 'utf8'), source);
    }
    answer = accept;
    const fixed = await client.callTool(request);
    assert.deepEqual(fixed.structuredContent, { status: 'corrected', changes: 2, remaining: 0 });
    assert.equal(forms.length, 4);
    for (const form of forms) {
      assert.equal(form.mode, 'form');
      assert.equal(form.requestedSchema.properties.confirm.type, 'boolean');
      assert.ok(form.message.includes(args.file));
      assert.ok(form.message.includes('drafts/자막 1.fixed.ass'));
      assert.match(form.message, /2 placement changes/);
      assert.ok(!form.message.includes(root));
    }
    assert.doesNotMatch(JSON.stringify([forms, fixed]), /tiny crab|벌써|And now/);
    const expected = source.replace('1650', '1370').replace('0,,And now', '550,,And now');
    assert.equal(await readFile(input, 'utf8'), source);
    assert.equal(await readFile(output, 'utf8'), expected);
    const recheck = await client.callTool({
      name: 'check_captions', arguments: { ...args, file: 'drafts/자막 1.fixed.ass' }
    });
    assert.equal(recheck.structuredContent.status, 'clean');
    assert.equal((await client.callTool(request)).isError, true);
    assert.equal(forms.length, 4);
    assert.equal(await readFile(output, 'utf8'), expected);
  });
}

test('MCP blocks clean files, manual review and unexpected write options before asking', async context => {
  let prompts = 0;
  const { client, input, output } = await connect(context, 'legacy', async () => {
    prompts++;
    return accept;
  });
  for (const extra of [{ bottom: 0 }, { minMs: 3000 }, { right: 95 }, { approved: true }, { out: 'another.ass' }]) {
    const result = await client.callTool({ ...request, arguments: { ...args, ...extra } });
    assert.equal(result.isError, true);
  }
  assert.equal(prompts, 0);
  assert.equal(await readFile(input, 'utf8'), source);
  await assert.rejects(access(output), { code: 'ENOENT' });
});

test('MCP fails closed when a client cannot ask for confirmation', async context => {
  for (const mode of ['legacy', modern]) {
    const { client, output } = await connect(context, mode);
    const result = await client.callTool(request);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /cannot request form confirmation/);
    await assert.rejects(access(output), { code: 'ENOENT' });
  }
});

test('MCP declines a replaced parent folder even if the input file moves with it', async context => {
  const { client, root, input, output } = await connect(context, 'legacy', async () => {
    const saved = path.join(root, 'saved');
    await rename(path.dirname(input), saved);
    await mkdir(path.dirname(input));
    await rename(path.join(saved, path.basename(input)), input);
    return accept;
  });
  assert.equal((await client.callTool(request)).isError, true);
  assert.equal(await readFile(input, 'utf8'), source);
  await assert.rejects(access(output), { code: 'ENOENT' });
});

test('a cancelled write removes its new file and preserves an existing destination', async context => {
  const { root, output } = await connect(context, 'legacy');
  const project = await workspace(root);
  const { directory } = await readCaption(project, args.file);
  const controller = new AbortController();
  const check = controller.signal.throwIfAborted.bind(controller.signal);
  let calls = 0;
  context.mock.method(controller.signal, 'throwIfAborted', () => {
    if (++calls === 2) controller.abort();
    check();
  });
  const destination = 'drafts/자막 1.fixed.ass';
  await assert.rejects(writeCopy(project, destination, directory, source, controller.signal), { name: 'AbortError' });
  await assert.rejects(access(output), { code: 'ENOENT' });
  await writeFile(output, 'Existing draft', { flag: 'wx' });
  await assert.rejects(writeCopy(project, destination, directory, source, new AbortController().signal), { code: 'EEXIST' });
  assert.equal(await readFile(output, 'utf8'), 'Existing draft');
});

test('MCP rechecks the source and destination after asking', async context => {
  let onPrompt;
  const { client, input, output } = await connect(context, 'legacy', async () => {
    await onPrompt();
    return accept;
  });
  const changed = source.replace('1650', '1750');
  onPrompt = () => writeFile(input, changed);
  assert.equal((await client.callTool(request)).isError, true);
  assert.equal(await readFile(input, 'utf8'), changed);
  await assert.rejects(access(output), { code: 'ENOENT' });
  onPrompt = () => writeFile(output, 'Existing draft', { flag: 'wx' });
  assert.equal((await client.callTool(request)).isError, true);
  assert.equal(await readFile(output, 'utf8'), 'Existing draft');
});

test('MCP confirmation cannot be reused or transferred to another file or preset', async context => {
  const { root, client, output } = await connect(context, modern, undefined, true);
  await writeFile(path.join(root, 'other.ass'), source);
  const inputResponses = { confirm: accept };
  const confirm = (requestState, options) => client.callTool({
    ...request, arguments: { ...args, ...options }, requestState, inputResponses
  });
  assert.equal((await confirm(undefined, {})).isError, true);
  for (const change of [{ file: 'other.ass' }, { platform: 'tiktok' }, { minMs: 0 }]) {
    const first = await client.callTool(request, { allowInputRequired: true });
    assert.equal(first.resultType, 'input_required');
    assert.match(first.requestState, /^[a-f0-9]{64}$/);
    assert.equal((await confirm(first.requestState, change)).isError, true);
    await assert.rejects(confirm(first.requestState, {}), /Invalid or expired requestState/);
  }
  await assert.rejects(access(output), { code: 'ENOENT' });
  await assert.rejects(access(path.join(root, 'other.fixed.ass')), { code: 'ENOENT' });
});
