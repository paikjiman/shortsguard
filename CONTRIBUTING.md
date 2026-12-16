# Contributing to ShortsGuard

## Report an incorrect placement

Start with [the sample file](examples/vertical.ass). Change just enough to reproduce the problem, keeping the `PlayRes` settings, style, override tags and timing that matter. Use invented text and remove identifying details such as names, paths and file metadata. Do not upload client footage or unpublished captions.

Include the exact command, Node.js version, operating system, expected placement and actual result. If a rendered caption differs from the estimate, include your renderer version and font name. A cropped screenshot of the synthetic example is helpful.

## Propose a change

1. Use Node.js 22 or newer. Run `npm ci --ignore-scripts` and `npm test` from the repository root before changing code. The MCP tests use local stdio clients and synthetic captions. On Windows, use `npm.cmd` in place of `npm` if PowerShell blocks scripts.
2. For a bug, add a small regression case in `test/` that fails before the fix. For placement changes, check that the text, timing and horizontal position stay intact and that running the fix twice gives the same result.
3. Run `npm test` again. For layout changes, also run `npm run test:render` with FFmpeg, its `ass` filter, and Latin and Korean fonts. State what you could not run.
4. In your pull request, explain what went wrong and how to reproduce it. Include before and after values and mention any new manual-review cases. Never commit private media or real production files.
