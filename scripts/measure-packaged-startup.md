# Packaged startup measurement

Build a packaged app from the revision to measure, then run:

```sh
node scripts/measure-packaged-startup.mjs '/absolute/path/to/packaged/executable' 3
# Optional: three fresh profiles, each with 1,000 synthetic notes
node scripts/measure-packaged-startup.mjs '/absolute/path/to/packaged/executable' 3 1000
```

Each run launches the executable directly with `XWORKSPACE_STARTUP_DIAGNOSTICS=1` and a fresh disposable profile under `outputs/startup-measurement/`, then deletes that profile after the process exits. It waits for a successful first snapshot and the renderer-ready signal, and prints JSON lines containing only fixed event names and elapsed milliseconds. An optional fourth argument creates that many synthetic notes, registers their folder via `out/cli/xworkspace.js` (build it first with `npm run build:cli`), and also waits for its first index pass. The existing application profile is not used. Use an executable built from the code being measured; an older build may not emit the required marks and will time out. The script terminates the measured app once ready, so do not point it at a wrapper that starts unrelated applications.

`launchToReadyMs` measures from the script spawning the executable until it receives the renderer-ready log. Event offsets use the main process monotonic clock and exclude time before that clock starts; snapshot start/end are received from the renderer and include console-message delivery latency. Ready means the initial load completed, not that the screen has painted or that background indexing has finished. A snapshot failure is rejected even if the renderer signals ready. First-run database creation is included in every sample. OS caches may be warm: multiple samples are not a cold-cache benchmark, and an empty isolated profile does not represent a populated store or indexed folders.

To inspect diagnostics manually, opt in with `XWORKSPACE_STARTUP_DIAGNOSTICS=1` and an explicit disposable `--user-data-dir`. Lines prefixed `[startup]` contain fixed event names and timings. `index` and `tree` events report operation duration rather than a startup offset, plus the number of changed index entries or tree nodes, respectively; they contain no paths or folder identifiers. Other application or system logs are outside this diagnostic format and can contain sensitive information; do not publish them without review.
