import { parseAss, timeMs } from './ass.js';

const defaultStyles = /^(?:default|subtitles?|captions?|captionfill|captionoutline|speech)$/i;
const position = /\\pos\(\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*\)/d;

export const presets = Object.freeze({
  generic: Object.freeze({ bottom: 25, right: 0 }),
  'youtube-shorts': Object.freeze({ bottom: 25, right: 14 }),
  tiktok: Object.freeze({ bottom: 28, right: 16 }),
  'instagram-reels': Object.freeze({ bottom: 30, right: 12 })
});

export const drawingAdvice = 'ASS vector drawing detected. Review the shape and captions together in a rendered preview.';

function lineWidth(text, size, spacing, scale) {
  let width = 0;
  for (const glyph of text) {
    if (/\p{Mark}|\u200d/u.test(glyph)) continue;
    const em = /[ ilI.,'!:|]/.test(glyph) ? 0.32 : /[MW@]/.test(glyph) ? 0.9 :
      /[\x20-\x7e]/.test(glyph) ? 0.58 : 1;
    width += size * em + spacing;
  }
  return width * scale / 100;
}

function horizontalBox(event, style, width, alignment, lines, maxima, halo, explicitX) {
  const column = (alignment - 1) % 3;
  let anchorX = explicitX;
  if (anchorX === undefined) {
    if (!/^\d+$/.test(event.left) || !/^\d+$/.test(event.right)) throw Error('Invalid horizontal margins.');
    const left = Number(event.left) || style.left;
    const right = Number(event.right) || style.right;
    if (![left, right].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw Error('Invalid horizontal margins.');
    }
    anchorX = [left, (width + left - right) / 2, width - right][column];
  }
  let widest = 0;
  for (const line of lines) {
    widest = Math.max(widest, lineWidth(line, maxima.fs, maxima.fsp, maxima.fscx));
  }
  const edge = Math.ceil(anchorX + widest * (1 - column / 2) + halo);
  if (!Number.isSafeInteger(edge)) throw Error('Invalid horizontal dimensions.');
  return { anchorX, edge };
}

function geometry(event, style, width, height) {
  const blocks = [...event.text.matchAll(/\{([^{}]*)\}/g)];
  const tags = blocks.map(block => block[1]).join(' ');
  const visible = event.text.replace(/\{[^{}]*\}/g, '');
  if (/\\p\s*[+-]?0*[1-9]/i.test(tags)) throw Error(drawingAdvice);
  if (/[{}]/.test(visible) || event.effect || style.angle !== 0 ||
      /\\(?:move|org|i?clip|fr|fa[xy]|r|a\s*[+-]?\d|pbo|blur|be\d)/i.test(tags)) {
    throw Error('Review legacy alignment, movement, clipping, rotation, effects or style resets manually.');
  }
  const alignmentTags = [...tags.matchAll(/\\an([1-9])(?!\d)/g)];
  if (alignmentTags.length > 1 || alignmentTags.length !== (tags.match(/\\an/gi) ?? []).length ||
      /\\t\([^)]*\\an/i.test(tags)) {
    throw Error('Use one valid alignment override.');
  }
  const alignment = Number(alignmentTags[0]?.[1] ?? style.alignment);
  const maxima = {
    fs: style.size, fscy: style.scale, fscx: style.scaleX, fsp: Math.max(0, style.spacing),
    bord: style.outline, shad: style.shadow
  };
  for (const tag of tags.matchAll(/\\(fsc[xy]|fsp|fs(?!c|p)|[xy]?bord|[xy]?shad)([^\\})\s]*)/g)) {
    const key = tag[1].replace(/^[xy]/, '');
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(tag[2])) throw Error('Unsupported size override.');
    maxima[key] = Math.max(maxima[key], Number(tag[2]));
  }
  if (!Number.isInteger(alignment) || alignment < 1 || alignment > 9 ||
      !Object.values(maxima).every(Number.isFinite) || maxima.fs <= 0 || maxima.fscy <= 0 ||
      maxima.fscx <= 0 || maxima.bord < 0 || maxima.shad < 0) throw Error('Invalid style dimensions or alignment.');
  const lines = visible.replaceAll('\\h', ' ').split(/\\[Nn]/);
  const textHeight = Math.ceil(lines.length * maxima.fs * maxima.fscy / 100 * 1.25);
  const halo = Math.ceil(Math.max(12 * height / 1920, maxima.bord + maxima.shad));
  if (!Number.isSafeInteger(textHeight + halo)) throw Error('Invalid caption dimensions.');
  const below = alignment <= 3 ? 0 : alignment <= 6 ? Math.ceil(textHeight / 2) : textHeight;
  const bounds = {
    above: textHeight - below + halo, below: below + halo, alignment,
    fontSize: maxima.fs * maxima.fscy / 100, stretch: maxima.fscx / maxima.fscy,
    text: lines.join('\n')
  };
  const positions = (tags.match(/\\pos/gi) ?? []).length;
  if (positions) {
    const block = blocks.find(entry => position.test(entry[1]));
    const match = block && position.exec(block[1]);
    if (positions !== 1 || !match || !Number.isFinite(Number(match[1])) ||
        !Number.isFinite(Number(match[2])) || /\\t\([^)]*\\pos/i.test(tags)) {
      throw Error('Expected a single static \\pos(x,y).');
    }
    return {
      ...bounds, ...horizontalBox(event, style, width, alignment, lines, maxima, halo, Number(match[1])),
      field: 'posY', anchor: Number(match[2]), original: match[2],
      offset: event.textOffset + block.index + 1 + match.indices[2][0]
    };
  }
  if (alignment > 3 || !/^\d+$/.test(event.margin)) {
    throw Error('Without \\pos, use bottom alignment with a numeric MarginV.');
  }
  const margin = Number(event.margin) || style.margin;
  if (!Number.isSafeInteger(margin) || margin < 0) throw Error('Invalid vertical margin.');
  return {
    ...bounds, ...horizontalBox(event, style, width, alignment, lines, maxima, halo),
    field: 'marginV', anchor: height - margin,
    original: event.margin, offset: event.marginOffset
  };
}

function inspectEvent(event, style, frame, placements, preview) {
  const { width, height, limit, minMs, right, rightLimit } = frame;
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
    box = geometry(event, style, width, height);
  } catch (error) {
    return review('unsupported', error.message);
  }
  const { anchor, above, below, field, original, offset } = box;
  if (preview) {
    Object.assign(preview, {
      text: box.text, anchorX: box.anchorX, anchor, alignment: box.alignment,
      fontSize: box.fontSize, stretch: box.stretch
    });
  }
  if (right > 0 && box.edge > rightLimit) {
    issues.push({
      ...details, code: 'right-overlap', fixable: false, estimatedRight: box.edge,
      message: `Estimated right edge ${box.edge} exceeds ${rightLimit}. Shorten the line or move it left.`
    });
  }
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

export function inspectAss(source, options = {}, previews) {
  const { platform = 'generic', minMs = 300, styles = [], layer } = options;
  if (typeof platform !== 'string' || !Object.hasOwn(presets, platform)) throw Error('Unknown platform preset.');
  const { bottom = presets[platform].bottom, right = presets[platform].right } = options;
  if (typeof source !== 'string') throw Error('Provide ASS source text.');
  if (styles !== 'all' && (!Array.isArray(styles) || styles.some(name => typeof name !== 'string' || !name.trim()))) {
    throw Error('Select styles by name or use "all".');
  }
  if (layer !== undefined && (!Number.isSafeInteger(layer) || layer < 0)) throw Error('Invalid layer.');
  if (!Number.isFinite(bottom) || bottom < 0 || bottom >= 100) {
    throw Error('Bottom must be a percentage from 0 to less than 100.');
  }
  if (!Number.isFinite(right) || right < 0 || right >= 100) {
    throw Error('Right must be a percentage from 0 to less than 100.');
  }
  if (!Number.isSafeInteger(minMs) || minMs < 0) throw Error('Minimum duration must be a nonnegative integer.');
  const { width, height, events, styles: definitions, parts } = parseAss(source);
  const limit = Math.floor(height * (100 - bottom) / 100);
  const rightLimit = Math.floor(width * (100 - right) / 100);
  const frame = { width, height, platform, bottom, right, limit, rightLimit, minMs };
  const issues = [];
  const placements = [];
  const selection = styles === 'all' ? null : new Set(styles);
  const coverage = new Map();
  let incomplete = false;
  let checked = 0;
  for (const event of events) {
    const name = event.style;
    if (!coverage.has(name)) coverage.set(name, { name, total: 0, checked: 0, standard: defaultStyles.test(name) });
    const style = coverage.get(name);
    style.total++;
    if (layer !== undefined && Number(event.layer) !== layer) continue;
    if (selection && (selection.size ? !selection.has(name) : !style.standard)) {
      if (!selection.size) incomplete = true;
      continue;
    }
    style.checked++;
    checked++;
    const preview = previews && { line: event.line, start: event.start, style: name };
    if (preview) previews.push(preview);
    issues.push(...inspectEvent(event, definitions.get(name), frame, placements, preview));
  }
  if (!checked) {
    throw Error(`No matching dialogue. Select a style or layer. Available styles: ${[...coverage.keys()].join(', ')}.`);
  }
  blockCollisions(placements, issues);
  const manual = issues.some(issue => !issue.fixable);
  const canFix = !incomplete && !manual;
  const findings = issues.map(({ offset, original, ...finding }) => {
    if (canFix) {
      const index = (finding.line - 1) * 2;
      const row = parts[index];
      parts[index] = row.slice(0, offset) + finding.to + row.slice(offset + original.length);
    }
    return finding;
  });
  const skipped = events.length - checked;
  const status = manual ? 'review' : skipped ? 'partial' : findings.length ? 'issues' : 'clean';
  const report = { ...frame, checked, skipped, incomplete, status, styles: [...coverage.values()], findings };
  if (previews) {
    const changes = new Map(findings.map(issue => [issue.line, issue]));
    for (const preview of previews) {
      const change = changes.get(preview.line);
      preview.target = canFix && change ? (change.field === 'posY' ? change.to : height - change.to) : preview.anchor;
      preview.flagged = Boolean(change);
    }
  }
  return { report, corrected: canFix ? parts.join('') : null };
}

export function inspect(source, options = {}, previews) {
  const { autoFix = false } = options;
  if (typeof autoFix !== 'boolean') throw Error('autoFix must be true or false.');
  const { report, corrected } = inspectAss(source, options, previews);
  if (!autoFix || corrected === null) return { report, corrected: null };
  const verified = inspectAss(corrected, options);
  if (verified.report.findings.length || verified.corrected !== corrected) {
    throw Error('Correction did not pass a second inspection. No output written.');
  }
  return { report, corrected };
}
