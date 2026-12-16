import { createHash, randomBytes } from 'node:crypto';
import { acceptedContent, CLIENT_CAPABILITIES_META_KEY, inputRequired, McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as schema from 'zod/v4';
import { timeMs } from './ass.js';
import { drawingAdvice, inspect, presets } from './layout.js';
import { maxBytes, outputAvailable, readCaption, workspace, writeCopy } from './workspace.js';

const percentage = schema.number().min(0).lt(100);
const inputSchema = schema.strictObject({
  file: schema.string().min(1).max(1024).describe('Project-relative .ass path with forward slashes.'),
  platform: schema.enum(Object.keys(presets)).optional().describe('Layout preset. Defaults to generic.'),
  bottom: percentage.optional().describe('Reserved bottom percentage.'),
  right: percentage.optional().describe('Reserved right percentage. Zero disables the rail check.'),
  minMs: schema.int().nonnegative().optional().describe('Minimum cue duration in ms. Defaults to 300.')
}, { error: 'Use only file, platform, bottom, right and minMs.' });
const confirmation = schema.object({
  confirm: schema.boolean().meta({ title: 'Create this corrected copy' })
});

const advice = {
  'bottom-overlap': 'Move the cue above the bottom band.',
  'right-overlap': 'Shorten the line or move it left of the right rail.',
  'short-duration': 'Check the reading time or minimum duration.',
  'invalid-time': 'Use h:mm:ss.cc with the end after the start.',
  'missing-style': 'Define the referenced style.',
  'top-overflow': 'Move the cue down inside the frame.',
  'no-room': 'Reduce the text height or reserved area.',
  'possible-collision': 'Check simultaneous captions before moving this cue.',
  unsupported: 'Review positioning, effects and style overrides manually.'
};

function failure(text) {
  return { isError: true, content: [{ type: 'text', text }] };
}

function summarize(report) {
  const { status, checked, skipped } = report;
  const findingCount = report.findings.length;
  const findings = report.findings.slice(0, 100).map(issue => {
    const { line, code, field, from, to } = issue;
    const start = timeMs(issue.start);
    const end = timeMs(issue.end);
    return {
      line, code,
      startMs: Number.isFinite(start) ? start : null,
      endMs: Number.isFinite(end) ? end : null,
      ...(issue.fixable && { field, from, to })
    };
  });
  const lines = [`${status}: ${checked} checked, ${skipped} skipped, ${findingCount} findings.`];
  for (const [index, finding] of findings.entries()) {
    const { line, code, startMs, endMs, field, from, to } = finding;
    const issue = report.findings[index];
    let reason = advice[code];
    if (code === 'unsupported' && issue.message === drawingAdvice) reason = drawingAdvice;
    if (code === 'right-overlap') {
      reason = `Estimated right edge ${issue.estimatedRight} exceeds ${report.rightLimit} of ${report.width}. ${reason}`;
    }
    if (code === 'short-duration') reason = `${issue.durationMs} ms is below ${report.minMs} ms. ${reason}`;
    const change = field ? ` ${field} ${from} -> ${to}.` : '';
    lines.push(`Line ${line} (${startMs ?? '?'}–${endMs ?? '?'} ms) ${code}: ${reason}${change}`);
  }
  if (findingCount > findings.length) lines.push('Showing only the first 100 findings.');
  if (status === 'review') lines.push('Manual review required. Automatic correction is blocked for this file.');
  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: { status, checked, skipped, findingCount, findings }
  };
}

function approvals() {
  const pending = new Map();
  return {
    issue(fingerprint) {
      const token = randomBytes(32).toString('hex');
      if (pending.size >= 64) pending.delete(pending.keys().next().value);
      pending.set(token, { fingerprint, expires: Date.now() + 300000 });
      return token;
    },
    verify(token) {
      const state = pending.get(token);
      pending.delete(token);
      if (!state || state.expires <= Date.now()) throw Error('Invalid confirmation.');
      return state;
    }
  };
}

async function runTool(project, args, request, approval) {
  const { file, ...options } = args;
  const state = request.requestState();
  if (state || request.inputResponses || request.droppedInputResponseKeys) {
    const reply = acceptedContent(request.inputResponses, 'confirm', confirmation);
    if (!approval || !state || reply?.confirm !== true) return failure('Copy not confirmed. No file written.');
  }
  let input;
  try {
    input = await readCaption(project, file);
  } catch {
    return failure('Use a project-relative UTF-8 .ass file up to 2 MiB. Check the path, links and permissions.');
  }
  const { source, directory, identity } = input;
  let result;
  try {
    if ((source.match(/^[^\S\r\n]*dialogue[^\S\r\n]*:/gim)?.length ?? 0) > 10000) {
      return failure('Split the file into at most 10,000 dialogue events per check.');
    }
    if ((source.match(/^[^\S\r\n]*style[^\S\r\n]*:/gim)?.length ?? 0) > 200) {
      return failure('Split the file into at most 200 style definitions per check.');
    }
    const settings = { ...options, styles: 'all', autoFix: Boolean(approval) };
    result = inspect(source, settings);
  } catch {
    return failure('Check the portrait ASS v4+ format, resolution, style and dialogue records.');
  }
  const { report, corrected } = result;
  if (report.styles.length > 200) return failure('Split the file into at most 200 dialogue styles per check.');
  if (!approval) return summarize(report);
  const fingerprint = createHash('sha256').update(JSON.stringify([args, identity])).update(source).digest('hex');
  if (state && state.fingerprint !== fingerprint) return failure('Input changed. Check the file again.');
  if (!report.findings.length) return failure('No changes needed. No file written.');
  if (report.status !== 'issues' || report.skipped || corrected === null) {
    return failure('Manual review required. Run check_captions for details. No file written.');
  }
  const output = file.slice(0, -4) + '.fixed.ass';
  if (Buffer.byteLength(corrected) > maxBytes || output.length > 1024) {
    return failure('The corrected copy would exceed the file size or path limit. Shorten the input first.');
  }
  const changes = report.findings.length;
  if (!state) {
    const available = await outputAvailable(project, output, directory).catch(() => null);
    if (available === null) return failure('Cannot verify the output directory. Check the project folder.');
    if (!available) return failure('The corrected copy already exists. No file written.');
    const { platform, bottom, right, minMs } = report;
    const message = `Create "${output}" from "${file}" with ${changes} placement changes? ` +
      `All styles, ${platform}, bottom ${bottom}%, right ${right}%, minimum ${minMs} ms. The original stays unchanged.`;
    return inputRequired({
      inputRequests: { confirm: inputRequired.elicit({ message, requestedSchema: confirmation }) },
      requestState: approval.issue(fingerprint)
    });
  }
  try {
    await writeCopy(project, output, directory, corrected, request.signal);
  } catch {
    if (request.signal.aborted) return failure('Copy cancelled.');
    return failure('Could not save the copy. Check the destination, permissions and available space.');
  }
  return {
    content: [{ type: 'text', text: `Created a verified .fixed.ass copy with ${changes} changes. The original is unchanged.` }],
    structuredContent: { status: 'corrected', changes, remaining: 0 }
  };
}

export async function startMcp(directory, allowWrite, version) {
  const project = await workspace(directory);
  serveStdio(() => {
    const approval = approvals();
    const server = new McpServer({ name: 'shortsguard', version }, {
      requestState: { verify: approval.verify }
    });
    server.registerTool('check_captions', {
      description: 'Inspect all dialogue styles in one local portrait ASS file. Report timing and estimated layout issues without caption text.',
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false }
    }, (args, context) => runTool(project, args, context.mcpReq));
    if (allowWrite) {
      server.registerTool('fix_captions', {
        description: 'Ask for confirmation to create a verified sibling .fixed.ass copy. Never overwrite. Use check_captions first.',
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
      }, (args, { mcpReq }) => {
        const capabilities = mcpReq.envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? server.server.getClientCapabilities();
        const forms = capabilities?.elicitation;
        if (!forms || (!forms.form && Object.keys(forms).length)) {
          return failure('This client cannot request form confirmation. No file written.');
        }
        return runTool(project, args, mcpReq, approval);
      });
    }
    return server;
  });
}
