self.onmessage = ({ data: { source, settings } }) => {
  try {
    const text = typeof source === 'string'
      ? source
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(source);
    const previews = [];
    const { report, corrected } = inspect(text, { styles: 'all', ...settings, autoFix: true }, previews);
    const count = report.findings.length;
    if (report.styles.length > 200 || previews.length > 10000) {
      throw Error('Too many styles or captions for the browser. Split this file or use the CLI.');
    }
    const findings = report.findings.toSorted((first, second) => Number(first.fixable) - Number(second.fixable));
    self.postMessage({
      report: {
        ...report, findings: findings.slice(0, 10), count,
        hasShort: findings.some(issue => issue.code === 'short-duration')
      },
      previews,
      corrected: count ? corrected : null
    });
  } catch (error) {
    const message = error.name === 'TypeError' ? 'Choose a UTF-8 encoded ASS file.' : error.message;
    self.postMessage({ error: message.slice(0, 350) });
  }
};
