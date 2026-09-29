# Notebook renderer OOM investigation — 2026-09-29

## Measurements

macOS arm64, Electron 39.7.0, production renderer. Values are JavaScript used
heap in MiB after two CDP garbage collections; they are not RSS or virtual
address-space sizes. The baseline is a preserved compiled workspace including
the user's existing uncommitted changes, before these fixes.

The temporary vault has 26 notes: one editable 80-paragraph note, a short
alternate note, and 24 long reference notes. Each phase repeats eight times:
edit and verify autosave on disk, open/dismiss a tree menu, switch between notes,
search the palette, rename through the tree menu, drag between folders, and a
combined edit/move/menu/switch cycle. Thus 56 cycles is more than 56 individual
actions. The extended run repeats each phase 24 times, for 168 cycles. Real notes
and app settings were not changed.

| Checkpoint              | Before, 56 cycles | After, 56 cycles | After, 168 cycles |
| ----------------------- | ----------------: | ---------------: | ----------------: |
| Warm-up                 |             52.19 |            28.07 |             28.06 |
| Edit complete           |             63.49 |            25.12 |             25.94 |
| Tree menu complete      |             63.46 |            25.29 |             26.26 |
| Note switching complete |            123.61 |            26.80 |             27.71 |
| Palette search complete |            117.04 |            30.10 |             31.88 |
| Rename complete         |            214.96 |            27.39 |             29.68 |
| Move complete           |            302.31 |            28.63 |             30.24 |
| Combined complete       |            488.41 |            29.51 |             30.89 |
| Growth from warm-up     |        **436.22** |         **1.44** |          **2.83** |

Retained growth fell approximately 99.7% in the matched workload. The extended
run passes the same 20 MiB growth guard. Final DOM listeners are 799 and 815 in
the two after runs, versus 818 at warm-up. These synthetic runs do not establish
stability over a 19-hour real-vault session.

## Evidence and fixes

The September 29 native crash was symbolicated with official Electron 39.7.0
macOS arm64 Breakpad symbols. Framework UUID
`4C4C445C-5555-3144-A190-D243DFC86DBB` matches the packaged binary. Its stack
includes `blink::ReportV8OOMError`, `v8::internal::V8::FatalProcessOutOfMemory`,
and allocation/GC retry frames. The main-process `render-process-gone` stack
only detects the renderer exit.

Heap snapshots showed eagerly rebuilt search indexes retained by old `App`
render contexts. Two search paths independently indexed every note.
`createSearchTextIndex` creates an object per normalized character's source
range, amplifying the leak. An exploratory 102-note snapshot held about
9.35 million `Object` instances after warm-up. Retainer paths linked the current
note snapshot callback, render contexts, cached callbacks, and obsolete
`commandPaletteSearchIndex` values. Removing eager indexes alone still grew
28.08 to 87.79 MiB over 168 cycles. Further snapshots showed chains of cached App
callbacks retaining old note previews.

- `commandPaletteSearchService.ts` owns lazy indexes outside render contexts,
  shares one note index across both search paths, and invalidates outdated
  indexes when source identities change. Queries refresh when sources change.
- `useAppCallback.ts` creates forwarding functions in a module factory. Each
  owns a live handler ref, updated at layout commit. Identity follows the supplied
  dependencies, while invocation uses the current committed handler. Older
  callback identities therefore cannot link older App render contexts.
- A revision read racing a rename still rejects with `ENOENT` to the renderer's
  existing reconciliation logic. This specific expected failure no longer
  broadcasts a fatal screen; unexpected read failures still do.

Menu-only cycles showed little retained growth. Switching, renaming, and moving
were the dominant reproduction paths because they refreshed note metadata and
created new search indexes and render contexts.

## Verification

`npm run build` passed. All 32 targeted unit tests and nine targeted Playwright
workflows passed. Coverage includes search and Unicode highlighting, index
invalidation, save coordination, snapshot scheduling, expected/unexpected IPC
failures, mixed palette results and entity opening, file/folder moves, tab
isolation, autosave focus, page-leave saves, and rename after unsaved edits.
Both final heap runs passed. Targeted ESLint passed with three existing App
dependency warnings.

```sh
rtk npm run test:e2e -- e2e/notebook-heap.spec.ts
```

The regression enforces less than 20 MiB retained growth by default. Set
`XINGULARITY_HEAP_SNAPSHOTS=1` for snapshots, `XINGULARITY_HEAP_CYCLES` for
repetitions, and `XINGULARITY_HEAP_NOTES` for the reference-note count.
`XINGULARITY_HEAP_APP_ENTRY` supports a preserved compiled main entry for
baseline comparison. Only baseline diagnosis should set
`XINGULARITY_HEAP_ASSERT_STABLE=0` to disable the guard.

Compact measurements: [notebook-heap-profile.json](notebook-heap-profile.json).
Raw reports and snapshots: `/private/tmp/xingularity-notebook-heap-*`.
