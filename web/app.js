const byId = id => document.getElementById(id);
const example = JSON.parse(byId('example').textContent);
const engine = URL.createObjectURL(new Blob([byId('engine').textContent], { type: 'text/javascript' }));
const bottom = byId('bottom');
const right = byId('right');
const platform = byId('platform');
const screens = document.querySelector('.screens');
const frames = document.querySelectorAll('.caption');
const styles = byId('style-list');
const cue = byId('cue');
const download = byId('download');
const file = byId('file');
const drop = byId('drop');
const result = byId('result');
const summary = byId('summary');
const statusText = byId('status');
const allowShort = byId('short');
let selection;
let activeWorker;
let deadline;
let preview;

function clearResult() {
  clearTimeout(deadline);
  activeWorker?.terminate();
  activeWorker = null;
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
  download.removeAttribute('href');
  download.hidden = true;
  byId('stats').textContent = '';
  byId('findings').replaceChildren();
  byId('duration').hidden = true;
}

function announce(message, tone = '') {
  summary.textContent = message;
  summary.dataset.tone = tone;
  statusText.textContent = message;
}

function clearPreview(message) {
  preview = null;
  screens.classList.add('unavailable');
  byId('picker').hidden = true;
  cue.replaceChildren();
  frames.forEach(frame => { frame.textContent = ''; });
  byId('illustration').textContent = message;
}

function showCue() {
  const { report, previews } = preview;
  const current = previews[cue.selectedIndex];
  if (!current) return;
  selection.line = current.line;
  const { width, height } = report;
  const { anchor, anchorX, alignment, target } = current;
  screens.classList.toggle('unavailable', anchor === undefined);
  if (anchor === undefined) {
    frames.forEach(frame => { frame.textContent = ''; });
    byId('illustration').textContent = 'This line needs manual review. No static position to preview.';
    return;
  }
  const column = (alignment - 1) % 3;
  const row = Math.floor((alignment - 1) / 3);
  const blocked = current.flagged && anchor === target;
  screens.classList.add('loaded');
  screens.classList.toggle('blocked', blocked);
  screens.style.setProperty('--ratio', `${width} / ${height}`);
  screens.style.setProperty('--frame-width', `${Math.max(100, 580 * width / height)}px`);
  screens.style.setProperty('--anchor', `${anchorX / width * 100}%`);
  screens.style.setProperty('--original', `${anchor / height * 100}%`);
  screens.style.setProperty('--corrected', `${target / height * 100}%`);
  screens.style.setProperty('--align', ['left', 'center', 'right'][column]);
  screens.style.setProperty('--origin', `${column * 50}%`);
  screens.style.setProperty('--shift-x', `${column * -50}%`);
  screens.style.setProperty('--shift-y', `${row * 50 - 100}%`);
  screens.style.setProperty('--stretch', current.stretch);
  screens.style.setProperty('--size', `${current.fontSize / width * 100}cqw`);
  frames.forEach(frame => { frame.textContent = current.text; });
  document.querySelector('.before').classList.toggle('clear', !current.flagged);
  byId('indicator').textContent = current.flagged ? '!' : '✓';
  byId('outcome').textContent = blocked ? '!' : '✓';
  byId('after-label').textContent = blocked ? 'Review' : anchor === target ? 'Same' : 'After';
  const placement = anchor === target ? `Y ${anchor}` : `Y ${anchor} → ${target}`;
  byId('illustration').textContent = `Line ${current.line} · ${placement} · Estimated, not a render`;
}

function showPreview(report, previews) {
  preview = { report, previews };
  const options = document.createDocumentFragment();
  for (const item of previews) {
    const label = `Line ${item.line} · ${item.start} · ${item.style}${item.flagged ? ' · !' : ''}`;
    options.append(new Option(label, item.line));
  }
  cue.replaceChildren(options);
  const selected = previews.findIndex(item => item.line === selection.line);
  cue.selectedIndex = selected >= 0 ? selected : Math.max(0, previews.findIndex(item => item.flagged));
  byId('picker').hidden = false;
  showCue();
}

function showStyles(report) {
  if (!styles.children.length) {
    for (const style of report.styles) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      checkbox.value = style.name;
      label.append(checkbox, `${style.name} (${style.total})`);
      styles.append(label);
    }
  }
  const custom = report.styles.some(style => !style.standard && style.checked);
  byId('styles').hidden = report.styles.length === 1 && !custom && !report.skipped;
  byId('style-note').textContent = report.skipped
    ? `Partial check: ${report.skipped} skipped. Unchecked styles will not be changed or checked for collisions.`
    : custom ? 'Custom styles included. Uncheck any titles or graphics you want left alone.' : '';
}

function showReport({ error, report, previews, corrected }) {
  clearResult();
  if (error) {
    clearPreview('No preview available.');
    announce(error, 'error');
    return;
  }
  showStyles(report);
  showPreview(report, previews);
  const { count, checked, skipped, findings, width, height } = report;
  byId('stats').textContent = `${width} × ${height} · ${checked} checked · ${skipped} skipped`;
  byId('duration').hidden = !allowShort.checked && !report.hasShort;
  for (const issue of findings) {
    const item = document.createElement('li');
    const change = issue.field === 'posY' ? 'Position Y' : 'MarginV';
    const prefix = corrected === null ? 'Proposed ' : '';
    const detail = issue.fixable ? `${prefix}${change}: ${issue.from} → ${issue.to}` : issue.message;
    const jump = document.createElement('button');
    jump.textContent = `Line ${issue.line} · ${detail}`;
    jump.onclick = () => {
      cue.value = String(issue.line);
      showCue();
      cue.focus();
    };
    item.append(jump);
    byId('findings').append(item);
  }
  if (count > findings.length) {
    const more = document.createElement('li');
    more.textContent = `${count - findings.length} more findings. Run the CLI for the full report.`;
    byId('findings').append(more);
  }
  if (!count) {
    if (skipped) announce(`Partial check · ${skipped} skipped`, 'warning');
    else announce('No findings in checked captions', 'pass');
  } else if (corrected === null) {
    announce(`${count} ${count === 1 ? 'finding' : 'findings'} · Manual review needed`, 'error');
  } else {
    const totals = `${count} ${count === 1 ? 'fix' : 'fixes'} ready`;
    if (skipped) announce(`${totals} · ${skipped} skipped`, 'warning');
    else announce(`${totals} · Rechecked`, 'pass');
    download.href = URL.createObjectURL(new Blob([corrected], { type: 'text/plain;charset=utf-8' }));
    download.download = selection.name.replace(/\.ass$/i, '.fixed.ass');
    download.hidden = false;
  }
}

function inspect() {
  if (!selection?.source) return;
  clearResult();
  announce('Checking captions…');
  const settings = {
    platform: platform.value || 'generic', bottom: bottom.valueAsNumber, right: right.valueAsNumber,
    minMs: allowShort.checked ? 0 : 300
  };
  if (styles.children.length) {
    settings.styles = Array.from(styles.querySelectorAll('input:checked'), input => input.value);
    if (!settings.styles.length) {
      clearPreview('Select a style to preview its captions.');
      byId('style-note').textContent = 'Nothing is selected. Check at least one box.';
      return announce('Select a style to check', 'warning');
    }
  }
  const worker = new Worker(engine);
  activeWorker = worker;
  function finish(message) {
    if (activeWorker === worker) showReport(message);
  }
  worker.onmessage = event => finish(event.data);
  worker.onerror = () => finish({ error: 'Could not start the local checker. Try the CLI instead.' });
  deadline = setTimeout(() => finish({ error: 'Check timed out. Try a smaller file or use the CLI.' }), 6000);
  worker.postMessage({ source: selection.source, settings });
}

async function load(input, sample = false) {
  clearResult();
  clearPreview('Reading your file…');
  styles.replaceChildren();
  byId('styles').hidden = true;
  allowShort.checked = false;
  const current = { name: input?.name ?? '' };
  selection = current;
  drop.hidden = true;
  result.hidden = false;
  byId('filename').textContent = current.name;
  announce('Reading file…');
  summary.focus({ preventScroll: true });
  if (!input || !/\.ass$/i.test(input.name) || input.size > 2 * 1024 * 1024) {
    clearPreview('No preview available.');
    return announce('Choose one .ass file up to 2 MiB.', 'error');
  }
  try {
    current.source = sample ? example.source : await input.arrayBuffer();
  } catch {
    if (selection === current) {
      clearPreview('No preview available.');
      announce('This file could not be read. Choose another file.', 'error');
    }
    return;
  }
  if (selection === current) inspect();
}

function reset() {
  clearResult();
  selection = null;
  clearPreview('Sample illustration · Estimated positions');
  styles.replaceChildren();
  screens.classList.remove('loaded', 'unavailable', 'blocked');
  screens.style.removeProperty('--ratio');
  screens.style.removeProperty('--frame-width');
  frames.forEach(frame => { frame.textContent = "Look down,\nthere's a tiny crab!"; });
  updateZone();
  result.hidden = true;
  drop.hidden = false;
  byId('filename').textContent = '';
  announce('');
  byId('choose').focus();
}

function updateZone() {
  const zone = bottom.valueAsNumber;
  const preset = example.presets[platform.value];
  if (preset && (zone !== preset.bottom || right.valueAsNumber !== preset.right)) platform.value = '';
  screens.style.setProperty('--reserve', `${zone}%`);
  screens.style.setProperty('--rail', `${right.value}%`);
  for (const input of [bottom, right]) {
    input.style.setProperty('--progress', `${input.valueAsNumber / Number(input.max) * 100}%`);
    input.setAttribute('aria-valuetext', `${input.value}%`);
  }
  byId('percent').value = `${zone}%`;
  byId('rail-percent').value = `${right.value}%`;
  if (selection) return inspect();
  const blocked = right.valueAsNumber > 0 && example.sampleEdge > 1 - right.valueAsNumber / 100;
  screens.classList.toggle('blocked', blocked);
  byId('outcome').textContent = blocked ? '!' : '✓';
  byId('after-label').textContent = blocked ? 'Review' : 'After';
  screens.style.setProperty('--original', `${example.positions[0]}%`);
  screens.style.setProperty('--corrected', `${example.positions[blocked ? 0 : zone]}%`);
  const clear = !blocked && example.positions[zone] === example.positions[0];
  document.querySelector('.before').classList.toggle('clear', clear);
  byId('indicator').textContent = clear ? '✓' : '!';
}

byId('choose').onclick = () => file.click();
byId('sample').onclick = () => load({ name: 'vertical.ass' }, true);
byId('reset').onclick = reset;
byId('again').onclick = reset;
file.onchange = () => {
  if (file.files.length) load(file.files[0]);
  file.value = '';
};
document.ondragover = event => event.preventDefault();
document.ondrop = event => event.preventDefault();
drop.ondragover = () => drop.classList.add('drag');
drop.ondragleave = () => drop.classList.remove('drag');
drop.ondrop = event => {
  drop.classList.remove('drag');
  const files = event.dataTransfer.files;
  load(files.length === 1 ? files[0] : null);
};
bottom.oninput = updateZone;
right.oninput = updateZone;
platform.onchange = () => {
  const preset = example.presets[platform.value];
  bottom.value = preset.bottom;
  right.value = preset.right;
  updateZone();
};
styles.onchange = inspect;
cue.onchange = showCue;
allowShort.onchange = inspect;
updateZone();

const dialog = document.querySelector('dialog');
byId('help').onclick = () => dialog.showModal();
byId('dismiss').onclick = () => dialog.close();
const copyButton = byId('copy-command');
copyButton.onclick = async () => {
  const command = byId('command');
  try {
    await navigator.clipboard.writeText(command.textContent);
    statusText.textContent = 'Command copied.';
    copyButton.querySelector('use').setAttribute('href', '#check');
    setTimeout(() => copyButton.querySelector('use').setAttribute('href', '#copy'), 1800);
  } catch {
    window.getSelection().selectAllChildren(command);
    statusText.textContent = 'Command selected. Use your device’s copy action.';
  }
};
