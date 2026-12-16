# Local caption checks with MCP

ShortsGuard can check a portrait ASS subtitle file from an AI editor before you render. It reads one file per request, checks all dialogue styles and returns timing, layout issues and suggested coordinates. It does not inspect MP4s, editor timelines or burned-in text.

The MCP server is available starting with `shortsguard@0.3.0`. Use Node.js 22 or newer.

## Registry setup

1. Find [ShortsGuard in the official MCP Registry](https://registry.modelcontextprotocol.io/?q=shortsguard). Check that the server ID is `io.github.paikjiman/shortsguard`.
2. In a client that supports registry configuration, set `--root` to the absolute path of a trusted folder containing your `.ass` files. For example, if your file is `D:\Video\Captions\draft.ass`, choose `D:\Video\Captions`.
3. Ask your client to run `check_captions` on `draft.ass` with the `youtube-shorts` preset. Use the filename relative to the folder you chose.

The [server manifest](server.json) starts the server in read-only mode and exposes only `check_captions`.

If your client cannot prompt for a folder, follow the manual setup below. To create corrected copies, see [Create a corrected copy](#create-a-corrected-copy).

## Try the sample

On Windows, open PowerShell in an empty folder and install the package locally. Then run the registration command for your client.

```powershell
npm.cmd install --ignore-scripts --save-exact shortsguard@0.3.1
$server = (Resolve-Path .\node_modules\shortsguard\bin\shortsguard.js).Path
$captions = (Resolve-Path .\node_modules\shortsguard\examples).Path
```

**Codex**

```powershell
codex.cmd mcp add shortsguard -- node "$server" mcp --root "$captions"
codex.cmd mcp get shortsguard
```

**Claude Code**

```powershell
claude mcp add --transport stdio --scope local shortsguard -- node "$server" mcp --root "$captions"
claude mcp get shortsguard
```

On macOS or Linux, install the same package and choose either client.

```sh
npm install --ignore-scripts --save-exact shortsguard@0.3.1
server="$PWD/node_modules/shortsguard/bin/shortsguard.js"
captions="$PWD/node_modules/shortsguard/examples"
```

For Codex, run `codex mcp add shortsguard -- node "$server" mcp --root "$captions"`. For Claude Code, use the registration command above.

If you work from a source checkout, run `npm ci --ignore-scripts` in the repository root instead. Set `server` and `captions` to the absolute paths of `bin/shortsguard.js` and `examples` in the checkout.

Start a new client session and ask for a check.

> Use ShortsGuard's `check_captions` on `vertical.ass` with `platform` set to `youtube-shorts`. Only use that tool to read the file. Show the times, reasons and proposed positions.

The sample contains three cues. Two extend into the bottom band.

| Time | Line | Suggested adjustment |
| --- | ---: | --- |
| 0–2 s | 14 | Move Y from 1650 to 1370. Keep X at 540. |
| 2–4 s | 15 | Leave the cue in place. |
| 4–6 s | 16 | Change the event's `MarginV` from 0 (inherited) to 550. |

For your own work, set `$captions` to the absolute path of a dedicated captions folder. Remove the sample registration and repeat the appropriate add command with the new path. Codex uses your user configuration. Claude Code's `local` scope applies to the current project. To disconnect, run `codex.cmd mcp remove shortsguard` or `claude mcp remove shortsguard -s local` and restart the client session.

## Create a corrected copy

By default the server exposes only `check_captions`. To enable `fix_captions`, append `--allow-write` after the root in the registration command. For example, after removing the read-only registration in Codex, run

```powershell
codex.cmd mcp add shortsguard -- node "$server" mcp --root "$captions" --allow-write
```

Start a fresh session and ask the client to use `fix_captions` with the same file and preset. Check the source, destination, change count and settings in the confirmation form. Use only a client you trust to present the form and honor your choice. The server relies on the client's response.

- The client must support MCP form elicitation. Accept the form with **Create this corrected copy** checked to write `vertical.fixed.ass`. A tool argument such as `approved: true` cannot authorize a write.
- Each request has a single-use confirmation valid for up to five minutes. Declining, cancelling, changing the source or switching settings blocks that request. A client may time out sooner.
- Only verified changes to static Y coordinates and event margins can be saved. A clean file, a manual-review finding or an occupied destination prevents creation. The server always uses the original folder and never overwrites a file.
- Ask the client to check `vertical.fixed.ass` with the same settings. Expect zero findings for the sample. Preview a render before publishing. The safe zones are estimates.

## Tool inputs and results

Both tools accept the same arguments.

```json
{
  "file": "drafts/captions.ass",
  "platform": "youtube-shorts",
  "bottom": 25,
  "right": 14,
  "minMs": 300
}
```

Only `file` is required. Use `/` even on Windows. `platform` defaults to `generic` and also accepts `youtube-shorts`, `tiktok` and `instagram-reels`. Omit `bottom` and `right` to use the [preset values](README.md#layout-presets). Overrides are percentages from 0 to less than 100. A right rail of 0 disables that check. `minMs` is a nonnegative integer and defaults to 300.

`check_captions` returns `status`, `checked`, `skipped`, `findingCount` and the first 100 `findings`. The total covers the entire file. Each finding has a line number, issue code and times in milliseconds. A malformed time becomes `null`. Fixable placements include `field`, `from` and `to` in ASS script units. A `review` status blocks the entire correction. A successful `fix_captions` reports `status: corrected`, the number of `changes` and `remaining: 0`.

For a right-side warning, compare the estimated right edge with the limit in the message. Preview the cue with the actual font before changing the line. A vector drawing may be a background plate behind text. Review the two together before moving either one. The tool leaves the file untouched in both cases.

## Privacy and file access

- ShortsGuard communicates over stdin and stdout. It opens no listening port and makes no upload. The AI client may send tool arguments, relative filenames, confirmation messages and results to its provider. Use the standalone CLI if those details are private.
- Results omit dialogue text, style names, absolute paths and raw timestamps. The client may have separate file-reading tools. The MCP root applies only to ShortsGuard.
- Use a trusted local directory. Absolute tool paths, parent traversal, links, junctions and files with multiple hard links are rejected. Avoid shared folders where other processes can replace directories while the server runs. Directory checks do not provide operating-system isolation.
- Input must be a regular UTF-8 ASS v4+ file with explicit portrait dimensions. The limits are 2 MiB, 10,000 dialogue events, 200 style definitions and 200 distinct dialogue styles. Split larger files or use the CLI.
