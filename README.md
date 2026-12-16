# ShortsGuard

Check an existing **ASS subtitle file** before burning it into a vertical video. Find captions that may sit behind the player controls, then write a separate copy with only their vertical placement changed. No uploads, video decoding, or runtime dependencies.

![Before and after: the first caption in the example moves above the lower quarter of the frame](examples/comparison.png)

The image shows a crop of the same cue rendered twice. The shaded band is a configurable editing rule, **not** a guarantee about any particular app or phone.

## Try it locally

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

## Use your own captions

```sh
node bin/shortsguard.js check first.ass second.ass --json
node bin/shortsguard.js check input.ass --style Main --layer 3
node bin/shortsguard.js fix input.ass --style Main --layer 3 --bottom 35 -o raised.ass
```

| Option | Meaning |
| --- | --- |
| `--bottom 25` | Reserve the lower 25% of the script height. Accepts `0` to less than `100`. |
| `--style NAME` | Select an exact, case-sensitive style. Repeat to include multiple styles. Replaces the defaults. |
| `--layer N` | Select only dialogue on this nonnegative layer. |
| `--min-ms 300` | Flag events shorter than 300 ms. Set to `0` for intentional word-by-word highlighting. Invalid or backwards times still fail. |
| `--json` | Print a `results` array with file names, counts, findings and proposed changes, not dialogue text. Redact paths and style names before sharing. |
| `-o FILE`, `--out FILE` | Required for `fix`, which accepts one input at a time. `check` is always read-only. |

By default the CLI checks `Default`, `Subtitle`, `Subtitles`, `Caption`, `Captions`, `CaptionFill`, `CaptionOutline` and `Speech` (case-insensitive). **Look at the skipped count.** Other styles may be titles or drawings. Select the relevant styles explicitly if your exporter uses different names. No matching dialogue is an error, not a pass.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Selected events passed, or a verified output was written. |
| `1` | Findings in `check`, or manual review required in `fix`. No partial corrections are written. |
| `2` | Usage, input, selection or file error. For batch checks this takes precedence over `1`. |

## What changes and what does not

- Input: UTF-8 ASS v4+ with standard style and event fields, explicit portrait `PlayResX` and `PlayResY`, and `h:mm:ss.cc` times. Coordinates are in script units, not necessarily output pixels.
- A single static `\pos` takes precedence over margins. Only its Y value can change. Without `\pos`, only bottom-aligned events are supported; the tool changes their event margin, not the shared style.
- The estimate uses alignment, explicit line breaks, font size, vertical scale, outline and shadow. The default lower limit on a 1080×1920 script is 1440. Corrections leave at least 70 script units of anchor clearance at that height, scaled for other resolutions.
- Text, timestamps, X coordinates, unrelated events, line endings and the UTF-8 BOM are preserved. A second inspection must find no remaining issues and produce the same bytes.
- Moving or clipped text, rotation, drawings, style resets, invalid durations, and placements with insufficient room require manual review. Simultaneous selected captions that would share a vertical band after different shifts also block the fix, even if horizontally separated.

This is a **vertical estimate**, not a renderer. It cannot check the right-hand button rail, automatic wrapping, every override tag, actual font metrics, existing overlaps, unselected layers or objects in a video. It cannot edit burned-in text, SRT or WebVTT. Always preview your final render.

## Verification

```sh
npm test
npm run test:render
```

If PowerShell blocks `npm.ps1`, use `npm.cmd test` and `npm.cmd run test:render`. No execution-policy changes are needed.

The first command runs the parser, layout and CLI tests. The optional second command needs FFmpeg with the `ass` filter and suitable Latin and Korean fonts. It renders the bundled example at 1080×1920 and 720×1280, compares visible pixels before and after, and checks that the middle cue is identical. It does not verify the glyphs themselves.

To generate a fresh comparison image of the first cue, run `node scripts/render-check.js --preview demo.png` with a new `.png` path. Existing images are not overwritten.

See [Contributing](CONTRIBUTING.md) for how to report a misplaced caption with a synthetic example or propose a fix. Please do not include unpublished captions, client footage or private paths.

## License

ShortsGuard is available under the [MIT License](LICENSE). Run it from a source checkout or a GitHub release archive. It is not published to npm.
