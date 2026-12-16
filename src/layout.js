import { parseAss, timeMs } from './ass.js';

const defaultStyles = /^(?:default|subtitles?|captions?|captionfill|captionoutline|speech)$/i;
const position = /\\pos\(\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*\)/d;

function geometry(event, style, height) {
  const blocks = [...event.text.matchAll(/\{([^{}]*)\}/g)];
  const tags = blocks.map(block => block[1]).join(' ');
  const visible = event.text.replace(/\{[^{}]*\}/g, '');
  if (/[{}]/.test(visible) || event.effect || style.angle !== 0 ||
      /\\(?:move|org|i?clip|fr|fa[xy]|r|a\s*[+-]?\d|pbo|p\s*[+-]?0*[1-9]|blur|be\d)/i.test(tags)) {
    throw Error('Review legacy alignment, movement, clipping, drawing, rotation, effects or style resets manually.');
  }
  const alignmentTags = [...tags.matchAll(/\\an([1-9])(?!\d)/g)];
  if (alignmentTags.length > 1 || alignmentTags.length !== (tags.match(/\\an/gi) ?? []).length ||
      /\\t\([^)]*\\an/i.test(tags)) {
    throw Error('Use one valid alignment override.');
  }
  const alignment = Number(alignmentTags[0]?.[1] ?? style.alignment);
  const maxima = { fs: style.size, fscy: style.scale, bord: style.outline, shad: style.shadow };
  for (const tag of tags.matchAll(/\\(fscy|fs(?!c|p)|[xy]?bord|[xy]?shad)([^\\})\s]*)/g)) {
    const key = tag[1].replace(/^[xy]/, '');
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(tag[2])) throw Error('Unsupported size override.');
    maxima[key] = Math.max(maxima[key], Number(tag[2]));
  }
  if (!Number.isInteger(alignment) || alignment < 1 || alignment > 9 ||
      !Object.values(maxima).every(Number.isFinite) || maxima.fs <= 0 || maxima.fscy <= 0 ||
      maxima.bord < 0 || maxima.shad < 0) throw Error('Invalid style dimensions or alignment.');
  const lines = visible.split(/\\[Nn]/).length;
  const textHeight = Math.ceil(lines * maxima.fs * maxima.fscy / 100 * 1.25);
  const halo = Math.ceil(Math.max(12 * height / 1920, maxima.bord + maxima.shad));
  if (!Number.isSafeInteger(textHeight + halo)) throw Error('Invalid caption dimensions.');
  const below = alignment <= 3 ? 0 : alignment <= 6 ? Math.ceil(textHeight / 2) : textHeight;
  const bounds = { above: textHeight - below + halo, below: below + halo };
  const positions = (tags.match(/\\pos/gi) ?? []).length;
  if (positions) {
    const block = blocks.find(entry => position.test(entry[1]));
    const match = block && position.exec(block[1]);
    if (positions !== 1 || !match || !Number.isFinite(Number(match[1])) ||
        !Number.isFinite(Number(match[2])) || /\\t\([^)]*\\pos/i.test(tags)) {
      throw Error('Expected a single static \\pos(x,y).');
    }
    return {
      ...bounds, field: 'posY', anchor: Number(match[2]), original: match[2],
      offset: event.textOffset + block.index + 1 + match.indices[2][0]
    };
  }
  if (alignment > 3 || !/^\d+$/.test(event.margin)) {
    throw Error('Without \\pos, use bottom alignment with a numeric MarginV.');
  }
  const margin = Number(event.margin) || style.margin;
  if (!Number.isSafeInteger(margin) || margin < 0) throw Error('Invalid vertical margin.');
  return {
    ...bounds, field: 'marginV', anchor: height - margin,
    original: event.margin, offset: event.marginOffset
  };
}

function inspectEvent(event, style, height, limit, minMs, placements) {
  const { line, start, end } = event;
  const startMs = timeMs(start);
  const endMs = timeMs(end);
  const durationMs = endMs - startMs;
  const details = { line, start, end, style: event.style, layer: event.layer, durationMs };
  const issues = [];
  function review(code, message) {
    return [...issues, { ...details, code, message, fixable: false }];
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return review('invalid-time', 'Use h:mm:ss.cc with end after start.');
  }
  if (durationMs < minMs) {
    issues.push({
      ...details, code: 'short-duration', fixable: false,
      message: `Duration ${durationMs} ms is below ${minMs} ms.`
    });
  }
  if (!style) return review('missing-style', 'The referenced style is undefined.');
  let box;
  try {
    box = geometry(event, style, height);
  } catch (error) {
    return review('unsupported', error.message);
  }
  const { anchor, above, below, field, original, offset } = box;
  if (anchor < above) return review('top-overflow', 'Estimated text extends above the frame.');
  const overlaps = anchor + below > limit;
  const clearance = Math.ceil(70 * height / 1920);
  const target = overlaps ? Math.min(limit - below, limit - clearance) : anchor;
  if (target < above) return review('no-room', 'Caption cannot fit above the reserved area.');
  placements.push({
    line, start: startMs, end: endMs, top: target - above, bottom: target + below,
    shift: target - anchor
  });
  if (!overlaps) return issues;
  const replacement = field === 'posY' ? target : height - target;
  issues.push({
    ...details, code: 'bottom-overlap', fixable: true, field,
    from: Number(original), to: replacement, estimatedBottom: Math.ceil(anchor + below),
    offset, original
  });
  return issues;
}

function blockCollisions(placements, issues) {
  const changes = new Map(issues.filter(issue => issue.fixable).map(issue => [issue.line, issue]));
  if (!changes.size) return;
  const active = new Set();
  for (const current of placements.sort((first, second) => first.start - second.start)) {
    for (const other of active) {
      if (other.end <= current.start) {
        active.delete(other);
        continue;
      }
      if (current.shift === other.shift || current.bottom <= other.top || other.bottom <= current.top) continue;
      for (const [caption, neighbor] of [[current, other], [other, current]]) {
        const issue = changes.get(caption.line);
        if (!issue?.fixable) continue;
        issue.fixable = false;
        issue.code = 'possible-collision';
        issue.message = `Proposed placement could overlap line ${neighbor.line}. Review both captions.`;
      }
    }
    active.add(current);
  }
}

export function inspectAss(source, { bottom = 25, minMs = 300, styles = [], layer } = {}) {
  if (!Number.isFinite(bottom) || bottom < 0 || bottom >= 100) {
    throw Error('Bottom must be a percentage from 0 to less than 100.');
  }
  if (!Number.isSafeInteger(minMs) || minMs < 0) throw Error('Minimum duration must be a nonnegative integer.');
  const { width, height, events, styles: definitions, parts } = parseAss(source);
  const limit = Math.floor(height * (100 - bottom) / 100);
  const issues = [];
  const placements = [];
  let checked = 0;
  for (const event of events) {
    if (layer !== undefined && Number(event.layer) !== layer) continue;
    if (styles.length ? !styles.includes(event.style) : !defaultStyles.test(event.style)) continue;
    checked++;
    issues.push(...inspectEvent(event, definitions.get(event.style), height, limit, minMs, placements));
  }
  if (!checked) {
    const available = [...new Set(events.map(event => event.style))].join(', ');
    throw Error(`No matching dialogue. Check --style and --layer. Available styles include ${available}.`);
  }
  blockCollisions(placements, issues);
  const canFix = issues.every(issue => issue.fixable);
  const findings = issues.map(({ offset, original, ...finding }) => {
    if (canFix) {
      const index = (finding.line - 1) * 2;
      const row = parts[index];
      parts[index] = row.slice(0, offset) + finding.to + row.slice(offset + original.length);
    }
    return finding;
  });
  const report = {
    width, height, bottom, limit, minMs, checked, skipped: events.length - checked, findings
  };
  return { report, corrected: canFix ? parts.join('') : null };
}
