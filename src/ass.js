const styleFields = 'Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding';
const eventFields = 'Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text';

function readStyle(value, line) {
  const fields = value.split(',').map(field => field.trim());
  const numeric = [2, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21];
  if (fields.length !== 23 || !fields[0] || numeric.some(index => !/^-?\d+(?:\.\d*)?$/.test(fields[index]))) {
    throw Error(`Line ${line} has an invalid V4+ style.`);
  }
  return {
    name: fields[0],
    size: Number(fields[2]),
    scaleX: Number(fields[11]),
    scale: Number(fields[12]),
    spacing: Number(fields[13]),
    angle: Number(fields[14]),
    outline: Number(fields[16]),
    shadow: Number(fields[17]),
    alignment: Number(fields[18]),
    left: Number(fields[19]),
    right: Number(fields[20]),
    margin: Number(fields[21])
  };
}

function readDialogue(row, line) {
  const fields = [];
  let start = row.indexOf(':') + 1;
  let marginOffset;
  for (let index = 0; index < 9; index++) {
    const end = row.indexOf(',', start);
    if (end < 0) throw Error(`Line ${line} has an incomplete Dialogue record.`);
    const raw = row.slice(start, end);
    if (index === 7) marginOffset = start + raw.length - raw.trimStart().length;
    fields.push(raw.trim());
    start = end + 1;
  }
  if (!/^\d+$/.test(fields[0]) || !fields[3]) throw Error(`Line ${line} needs a numeric layer and style.`);
  return {
    line, layer: fields[0], start: fields[1], end: fields[2], style: fields[3],
    left: fields[5], right: fields[6], margin: fields[7], marginOffset,
    effect: fields[8], text: row.slice(start), textOffset: start
  };
}

export function parseAss(source) {
  if (source.includes('\0')) throw Error('Expected UTF-8 ASS text without NUL bytes.');
  const parts = source.split(/(\r\n|\r|\n)/);
  const styles = new Map();
  const events = [];
  const info = new Map();
  let section = '';
  for (let index = 0; index < parts.length; index += 2) {
    const row = parts[index];
    const line = index / 2 + 1;
    const header = row.trim().match(/^\[([^\]]+)\]$/);
    if (header) {
      section = header[1].toLowerCase();
      continue;
    }
    const colon = row.indexOf(':');
    if (colon < 0 || row.trimStart().startsWith(';')) continue;
    const key = row.slice(0, colon).trim().toLowerCase();
    const value = row.slice(colon + 1).trim();
    if (section === 'script info') {
      if (info.has(key) && /^(playres[xy]|scripttype)$/.test(key)) {
        throw Error(`Line ${line} repeats ${key}.`);
      }
      info.set(key, value);
    }
    if (section !== 'v4+ styles' && section !== 'events') continue;
    if (key === 'format') {
      const expected = section === 'events' ? eventFields : styleFields;
      if (value.replace(/\s/g, '').toLowerCase() !== expected.toLowerCase()) {
        throw Error(`Line ${line} uses a nonstandard ASS ${section} format.`);
      }
    }
    if (section === 'v4+ styles' && key === 'style') {
      const style = readStyle(value, line);
      if (styles.has(style.name)) throw Error(`Line ${line} repeats a style name.`);
      styles.set(style.name, style);
    }
    if (section === 'events' && key === 'dialogue') events.push(readDialogue(row, line));
  }
  if (info.has('scripttype') && info.get('scripttype').toLowerCase() !== 'v4.00+') {
    throw Error('Only ASS v4.00+ is supported.');
  }
  const width = Number(info.get('playresx'));
  const height = Number(info.get('playresy'));
  if (!['playresx', 'playresy'].every(key => /^\d+$/.test(info.get(key))) ||
      ![width, height].every(value => Number.isSafeInteger(value) && value > 0) || width >= height) {
    throw Error('Provide a portrait ASS script with explicit PlayResX and PlayResY.');
  }
  if (!events.length) throw Error('No Dialogue events in [Events].');
  return { width, height, styles, events, parts };
}

export function timeMs(value) {
  const stamp = /^(\d+):([0-5]\d):([0-5]\d)\.(\d{2})$/.exec(value);
  if (!stamp) return NaN;
  const [, hours, minutes, seconds, centiseconds] = stamp.map(Number);
  const total = hours * 3600000 + minutes * 60000 + seconds * 1000 + centiseconds * 10;
  return Number.isSafeInteger(total) ? total : NaN;
}
