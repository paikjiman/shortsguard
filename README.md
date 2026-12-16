# ShortsGuard

[![CI](https://github.com/paikjiman/shortsguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/paikjiman/shortsguard/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/shortsguard)](https://www.npmjs.com/package/shortsguard)
[![Latest release](https://img.shields.io/github/v/release/paikjiman/shortsguard)](https://github.com/paikjiman/shortsguard/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-6552d5)](LICENSE)

**Catch low captions before you render a vertical video.** ShortsGuard checks existing ASS subtitles for Shorts, Reels and TikTok workflows. It can move a static `\pos` or adjust an inherited bottom margin without changing text, timing or horizontal positions. It runs locally without uploading subtitles or decoding video.

[Open the browser checker](https://paikjiman.github.io/shortsguard/) · [Watch the demo](examples/demo.gif) · [Run the sample](#try-the-sample) · [Local MCP](MCP.md) · [CLI options](#use-your-own-captions) · [JavaScript](#javascript-api) · [GitHub Action](#github-action)

**No installation needed:** open the checker and click **Try sample**. Two of the three captions sit too low. Download the corrected copy and check it again, or [run the checker offline](#try-the-offline-browser-demo).

## Run without cloning

With Node.js 22+ and npm, run [ShortsGuard from npm](https://www.npmjs.com/package/shortsguard) in the folder containing your portrait `.ass` file. Replace `captions.ass` with your filename. On Windows, use `npx.cmd` if PowerShell blocks `npx.ps1`.

```sh
npx shortsguard check captions.ass --all-styles --platform youtube-shorts
npx shortsguard fix captions.ass --all-styles --platform youtube-shorts -o raised.ass
npx shortsguard check raised.ass --all-styles --platform youtube-shorts
```

Run the commands separately. `check` returns `1` when it finds issues. `fix` writes a **new file** only if the whole selection passes reinspection. If a finding needs manual review, edit the flagged lines before retrying. To pin this version, use `npx shortsguard@0.3.1`.

![Before and after: the first caption in the example moves above the lower quarter of the frame](examples/comparison.png)

The image shows a crop of the same cue rendered twice. The shaded band is a configurable editing rule, **not** a guarantee about any particular app or phone.

## Check from an AI editor

Point Codex or Claude Code at a captions folder using the [local MCP server](MCP.md). Ask “Check `captions.ass` for YouTube Shorts. Show the affected times and suggested positions.”

Find [ShortsGuard in the official MCP Registry](https://registry.modelcontextprotocol.io/?q=shortsguard) under `io.github.paikjiman/shortsguard`. Set `--root` to the absolute path of your captions folder. For clients without registry support, follow the [manual setup guide](MCP.md#try-the-sample).

The server checks all styles and returns findings without dialogue text. The client can see the requested relative path and results. The default is read-only. An opt-in tool can ask for confirmation before creating a verified `captions.fixed.ass` alongside the original. [Set up a sample project](MCP.md#try-the-sample).

## Try the sample

Use Node.js 22 or newer. Run these commands from the repository root; no install step is needed.

```sh
node bin/shortsguard.js check examples/vertical.ass
node bin/shortsguard.js fix examples/vertical.ass -o corrected.ass
node bin/shortsguard.js check corrected.ass
```

The first check deliberately exits with code `1`. It reports two placements to review in the [sample](examples/vertical.ass):

| Line | What controls the position | Before | After |
| --- | --- | --- | --- |
| 14 | Explicit `\pos(x,y)` | `\pos(540,1650)` | `\pos(540,1370)` |
| 15 | A caption already above the band | `\pos(540,980)` | Unchanged |
| 16 | Event `MarginV` | `0` (inherits 90 from the style) | `550` |

`fix` rechecks the proposed copy before writing. The last check should report zero findings. The output must be a **new** path, even when running the example again.

### Run before FFmpeg

Run `fix` before burning subtitles into a portrait video. In a POSIX shell or PowerShell 7+, `&&` skips the render if the correction fails. Use a fresh output path for each run.

```sh
npx shortsguard fix captions.ass -o raised.ass && ffmpeg -n -i input.mp4 -vf "ass=raised.ass" -c:a copy output.mp4
```

This step needs an FFmpeg build with the `ass` filter and the fonts used by your captions. **Check the skipped count** and preview the output. The filter renders all events, including styles you did not select.

### Try the offline browser demo

Download [shortsguard-0.3.1.html](https://github.com/paikjiman/shortsguard/releases/download/v0.3.1/shortsguard-0.3.1.html) and open it in your browser. Alternatively, from the source checkout, run `node scripts/build-web.js` and open `dist/index.html` directly.

Try the example or drop a portrait UTF-8 `.ass` file (up to 2 MiB, 200 dialogue styles and 10,000 selected events). The browser starts with **all dialogue styles** selected. Uncheck titles or graphics you want to leave alone. A partial check shows a warning; excluded events are not considered for collisions.

Pick a caption or click a finding to compare its text and estimated anchors on the illustrated background. The background is not your video, and the browser does not render ASS fonts or effects. A blocked correction has no download. When a copy is available, its positions have been rechecked. No server, tracking or file uploads.

## Use your own captions

```sh
npx shortsguard check first.ass second.ass --json
npx shortsguard check captions.ass --all-styles --platform youtube-shorts
npx shortsguard check input.ass --platform tiktok --right 12
npx shortsguard check highlights.ass --min-ms 0
npx shortsguard check input.ass --style Main --layer 3
npx shortsguard fix input.ass --style Main --layer 3 --bottom 35 -o raised.ass
```

| Option | Meaning |
| --- | --- |
| `--platform NAME` | Start from a layout preset. Defaults to `generic`. |
| `--bottom PERCENT` | Override the bottom band as a percentage of script height. |
| `--right PERCENT` | Override the full-height right rail as a percentage of script width. Zero disables the check. Both percentages accept `0` to less than `100`. |
| `--style NAME` | Select an exact, case-sensitive style. Repeat to include multiple styles. Replaces the defaults. |
| `--all-styles` | Include every dialogue style. Cannot be combined with `--style`. |
| `--layer N` | Select only dialogue on this nonnegative layer. |
| `--min-ms 300` | Flag events shorter than 300 ms. Set to `0` for intentional word-by-word highlighting. Invalid or backwards times still fail. |
| `--json` | Print a `results` array with file names, counts, findings and proposed changes, not dialogue text. Redact paths and style names before sharing. |
| `-o FILE`, `--out FILE` | Required for `fix`, which accepts one input at a time. `check` is always read-only. |

The CLI and JavaScript API default to `Default`, `Subtitle`, `Subtitles`, `Caption`, `Captions`, `CaptionFill`, `CaptionOutline` and `Speech` (case-insensitive). **An implicit style omission blocks a fix and returns CLI exit 1**, even when the selected captions are clean. Select names explicitly or use `--all-styles`. Deliberately excluded styles or layers still appear in the skipped count. No matching dialogue is an error, not a pass.

### Layout presets

| Starting preset | Bottom | Right |
| --- | ---: | ---: |
| `generic` | 25% | Off |
| `youtube-shorts` | 25% | 14% |
| `tiktok` | 28% | 16% |
| `instagram-reels` | 30% | 12% |

These are adjustable **project heuristics**, not official specifications or device measurements. The right check estimates the widest explicit line using character widths, font size, scale, spacing, alignment and horizontal margins or `\pos`. A possible rail overlap requires manual review and blocks the entire fix. Shorten the line, add a line break or move the anchor in your editor. ShortsGuard never changes X or text.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Selected events passed, or a verified output was written. |
| `1` | Findings in `check`, implicit style omissions or a blocked `fix`. No partial corrections are written. |
| `2` | Usage, input, selection or file error. For batch checks this takes precedence over `1`. |

## JavaScript API

Run `npm install shortsguard` in your project, then import `inspect` from an ES module.

```js
import { readFile, writeFile } from 'node:fs/promises';
import { inspect } from 'shortsguard';

const source = await readFile('captions.ass', 'utf8');
const { report, corrected } = inspect(source, {
  platform: 'youtube-shorts',
  styles: 'all',
  autoFix: true
});
console.log(report.status, report.checked, report.skipped, report.findings);
if (corrected !== null && report.findings.length) {
  await writeFile('raised.ass', corrected, { flag: 'wx' });
}
```

`inspect` takes **source text**, not a filename. `autoFix` defaults to `false`; `corrected` is `null` unless explicitly requested and verified. With `autoFix: true`, a clean file returns unchanged text. The report describes the original input. Its status is `clean`, `issues`, `partial` or `review`. Check `report.styles`, `report.skipped` and `report.incomplete` for coverage. Use `styles: ['Main', 'Speech']` to select names. The other options are `layer`, `minMs`, `bottom` and `right`. Invalid input or options throw. `presets` is also exported.

## GitHub Action

The read-only Node 24 action checks **all** dialogue styles. Add these steps to a job in your project's workflow. For reproducible builds, replace the release tag with the full SHA of the commit you reviewed.

```yaml
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
    with:
      persist-credentials: false
  - uses: paikjiman/shortsguard@v0.3.1
    id: captions
    with:
      input: 'subtitles/*.ass'
      platform: youtube-shorts
```

`input` is one workspace-relative ASS path or glob with forward slashes. Use `*`, `?` or `**` without parent traversal. Optional inputs: `platform`, `bottom`, `right` and `min-ms`. No matches, malformed inputs, skipped dialogue or findings fail the step. It reports `files`, `checked` and `findings` as numeric outputs, logs line numbers and issue codes, and never rewrites the subtitles.

## What changes and what does not

- Input: UTF-8 ASS v4+ with standard style and event fields, explicit portrait `PlayResX` and `PlayResY`, and `h:mm:ss.cc` times. Coordinates are in script units, not necessarily output pixels.
- A single static `\pos` takes precedence over margins. Only its Y value can change. Without `\pos`, only bottom-aligned events are supported; the tool changes their event margin, not the shared style.
- The estimate uses alignment, explicit line breaks, font size, vertical scale, outline and shadow. The default lower limit on a 1080×1920 script is 1440. Corrections leave at least 70 script units of anchor clearance at that height, scaled for other resolutions.
- Text, timestamps, X coordinates, unrelated events, line endings and the UTF-8 BOM are preserved. A second inspection must find no remaining issues and produce the same bytes.
- Moving or clipped text, rotation, drawings, style resets, invalid durations, and placements with insufficient room require manual review. Simultaneous selected captions that would share a vertical band after different shifts also block the fix, even if horizontally separated.

This is a **layout estimate**, not a renderer. It cannot check automatic wrapping, every override tag, exact glyph metrics, existing overlaps, unselected layers or objects in a video. It cannot edit burned-in text, SRT or WebVTT. Always preview your final render.

## Verification

From a source checkout with Node.js 22 or newer, install the dependencies for the local MCP server and its integration tests.

```sh
npm ci --ignore-scripts
npm test
npm run test:render
```

If PowerShell blocks `npm.ps1`, use `npm.cmd test` and `npm.cmd run test:render`. No execution-policy changes are needed.

`npm test` runs the parser, layout, CLI, API, browser worker, action and MCP tests. `npm run test:render` needs FFmpeg with the `ass` filter and suitable Latin and Korean fonts. It compares visible pixels at 1080×1920 and 720×1280, checks that the middle cue is unchanged and tests two right-edge positions at 1080×1920. It does not verify the glyphs themselves.

To generate a fresh comparison image of the first cue, run `node scripts/render-check.js --preview demo.png` with a new `.png` path. Existing images are not overwritten.

See [Contributing](CONTRIBUTING.md) for how to report a misplaced caption with a synthetic example or propose a fix. Please do not include unpublished captions, client footage or private paths.

## License

ShortsGuard is available under the [MIT License](LICENSE).
