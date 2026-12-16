import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { inspectAss, presets } from '../src/layout.js';

const root = new URL('../', import.meta.url);
const read = filename => readFile(new URL(filename, root), 'utf8');
const [template, styles, scene, app, parser, layout, worker, sample] = await Promise.all([
  'web/index.html', 'web/style.css', 'web/shore.svg', 'web/app.js',
  'src/ass.js', 'src/layout.js', 'web/worker.js', 'examples/vertical.ass'
].map(read));

const parserImport = "import { parseAss, timeMs } from './ass.js';";
if (!layout.startsWith(parserImport)) throw Error('Check the browser worker imports.');
const engine = [parser, layout.slice(parserImport.length), worker].join('\n').replace(/^export (?=function |const )/gm, '');
const positions = Array.from({ length: 41 }, (_, bottom) => {
  const { report, corrected } = inspectAss(sample, { bottom });
  const position = corrected?.match(/\\pos\(\d+,(\d+)\)/);
  if (!position) throw Error('Expected a static first cue for the preview.');
  return Number(position[1]) / report.height * 100;
});
const railCheck = inspectAss(sample, { right: 99 }).report;
const sampleEdge = Math.max(...railCheck.findings.filter(issue => issue.code === 'right-overlap')
  .map(issue => issue.estimatedRight)) / railCheck.width;

const assets = {
  version: JSON.parse(await read('package.json')).version,
  styles: styles.replace('shore.svg', `data:image/svg+xml;base64,${Buffer.from(scene).toString('base64')}`),
  engine,
  sample: JSON.stringify({ source: sample, positions, presets, sampleEdge }).replaceAll('<', '\\u003c'),
  app
};
export const page = template.replace(/\{\{(\w+)\}\}/g, (token, key) => {
  if (!Object.hasOwn(assets, key)) throw Error(`Unknown asset: ${token}`);
  return assets[key];
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const output = new URL('dist/', root);
  await mkdir(output, { recursive: true });
  await writeFile(new URL('index.html', output), page);
  console.log('Open dist/index.html in a browser. No server required.');
}
