# Benchmarks

Svedit keeps a history of its benchmark results, so you can see how a change moves the numbers, notice early when
something makes the editor slower, and judge whether an optimisation was worth it. The tools are development
tooling only: nothing here ships in the library packages.

## Quick start

```bash
pnpm bench                  # the working tree against main, 2,000 blocks, about 2 minutes
pnpm bench:record           # 2,000 and 6,000 blocks, twice as many runs, added to the history
pnpm bench:compare <a> <b>  # any two commits, branches or tags (b defaults to main)
pnpm bench:backfill         # measure past commits into the history (hours; resumable)
```

Then build the site (`pnpm build:site && pnpm preview`) and open `/perftest/history` for the charts.

The tools need Playwright's Chromium once: `cd packages/core && pnpm exec playwright install chromium`.

## What is measured

Every run mounts the same generated document (a deterministic mix of paragraphs, headings, stories with buttons,
lists and image grids, see `scripts/bench/suite.js`) in each binding's production build, and runs one suite:

| Metric                | What it times or counts                                                            |
| --------------------- | ---------------------------------------------------------------------------------- |
| `mount`               | Mounting the editor until the page is laid out                                     |
| `layout`              | One forced reflow after touching a single node: the layout floor every change pays |
| `caret`               | Moving a text caret one character                                                  |
| `type`                | Inserting one character, like typing                                               |
| `enter`               | Splitting the last text node                                                       |
| `enter_start`         | Splitting the first text node, so every block after it moves one index down        |
| `select_all`          | Selecting every top-level block                                                    |
| `resize`              | Relayout after changing the editor width                                           |
| `scroll`              | Rendering work of the frames one scroll step causes (90th percentile)              |
| `paste`               | Inserting 100 paragraphs                                                           |
| `delete` / `undo`     | Deleting the first 100 blocks, and undoing that                                    |
| `caret_across`        | Moving the caret from one block into the next, mid-document                        |
| `extend_selection`    | Extending a selection by a line across blocks, like shift+arrow down               |
| `drag_select`         | Growing the DOM selection by one block per step, see below                         |
| `enter_mid`           | Splitting a text node in the middle of the document                                |
| `<bench>_frame_work`  | Main-thread work of the frame after a short interaction, see below                 |
| `document_nodes`      | Nodes in the generated document (older eras lack some node types)                  |
| `dom_elements`        | Elements inside the editor                                                         |
| `anchor_names`        | Elements with a CSS anchor name (each costs layout time in Chromium)               |
| `shared_anchor_names` | Anchor names used by more than one element (these cost quadratically)              |
| `heap_mb`             | JavaScript heap after mounting, after a garbage collection                         |
| `js_kb`, `css_kb`     | Script and style the page loads                                                    |

Each timing starts right after a frame (so no frame is pending inside it), runs the action, flushes the framework, lets one task pass (so `selectionchange` handlers run), flushes
again and forces layout. Work deferred to a later frame, an observer or a timer is not timed; the suite checks that the
DOM shows the caret and the typed text in time, so a binding that defers rendering those fails instead of looking fast.
A short interaction does part of its work after its timing ends, in the frame that follows. For `caret`,
`caret_across`, `extend_selection` and `drag_select` a `<bench>_frame_work` figure stands beside the timing: the
main-thread time of that frame, from the start of an animation frame callback requested once the interaction's timing
has ended, through the frame's rendering, to the end of the tasks queued behind it. Style, layout, the main thread's
part of painting, the resize observers' callbacks (inside the rendering) and the intersection observers' callbacks
(tasks the rendering queues) run in that span. It holds neither the wait for the frame nor what the compositor and the
GPU do, so timing plus frame work is not the time until the change is visible; it is the main-thread work the
interaction causes in its first frame. Work in later frames is not in it. Where no frame comes within 50 ms the sample
is dropped. Frame work is measured in passes of its own, which repeat the interactions after the timings were taken:
waiting for a frame between two samples changes where the next frame falls, and with it the timing. `type` has no such
figure: at the sizes recorded its timing is longer than a frame, so the frame's work is already inside it.
A timing can catch a frame at its yield, whatever its length. A sample of `caret` at 6,000 blocks reads 1.2 ms without
one and 16 ms with one (the handler plus the frame's work), in runs of either; the record holds the median, which is
the handler's cost as long as fewer than half the samples of a run catch a frame.
`caret_across`, `extend_selection` and `drag_select` drive the DOM selection (`setBaseAndExtent`, `Selection.modify`),
which reaches the editor's `selectionchange` handling but not its pointer or key handlers.
A benchmark whose action did not happen (nothing deleted, the text did not grow) fails and records no number. Scroll
is timed as the main-thread work of the frame that scrolls and the frame after it, each from its scroll event or
animation frame callback through its rendering and the tasks queued behind it (the intersection observers' callbacks
and the re-render they cause), leaving out the idle time between frames; frame intervals would only show the
display's refresh rate. The counts barely depend on the machine, so they flag a
regression from a single run.

The in-page suite (`packages/demo-shared/src/perftest/suite.ts`, the `/perftest` page) times the benchmarks it has
the same way: the same steps, the same timing function and the same way of bringing a block into view. It differs
in four things. It has no `layout`, `select_all` and `enter_start` and no counts. Its
document comes from its own generator, with random ids, so its numbers do not compare with a record's. It reports the
median and the 95th percentile of the samples of one run, `scroll` included, where a record holds the median over
runs (the 90th percentile for `scroll`). And a benchmark whose action did not happen adds a warning there and keeps
its samples.

## How a run compares

Timings vary by 10 to 20% from one run to the next, and absolute milliseconds only mean something on one machine.
So every run measures two builds, interleaved: the reference, the target, the target, the reference (A B B A),
per binding and document size. Each page load is a fresh browser context. A metric's value is the median over
the runs of each run's median (the 90th percentile for scroll). Pages are served cross-origin isolated, so
`performance.now()` resolves to microseconds.

The table marks a timing `slower` or `faster` when it differs by more than 10% and the runs of the two builds don't
overlap; a count is marked `more` or `fewer` on any change (the heap: more than 5%), including a rise from zero.
Anything unmarked is noise.

The reference defaults to `origin/main` (else `main`). Builds of commits are cached in `.bench/builds/<commit>`
(ignored by git), so comparing with the same reference again only builds the working tree.

## The history

`pnpm bench:record` and `pnpm bench:backfill` append one JSON line per run to `bench/history/<machine>.jsonl`.
The machine id is the processor and memory size, e.g. `apple-m1-pro-16gb`; numbers from different machines are
never mixed. Commit the history file along with the change it measured, so a pull request shows its effect. Two
branches that both record append to the same file; `.gitattributes` merges it as a union, so both lines stay.

The history page marks where the Chromium version changed with a dotted line: a step there may be the engine.
In ratio mode it shows one reference build at a time, since ratios against different references don't compare.

A record holds the target and reference commits, the machine (processor, memory, OS, Node and Chromium versions),
the suite version, the configuration, and per binding, size and metric the value, the range over the runs, the
reference's value, the ratio and the verdict. Use `--label "…"` to name an experiment, so the history also shows
optimisations that were tried and not kept.

Record from a quiet machine: close other heavy work, keep it plugged in, and don't run two benchmarks at once.

## The backfill

`pnpm bench:backfill` measures past commits into the history: by default every 10th commit of main's first-parent
history and every 5th commit of the current branch since main. Each commit is measured interleaved with one fixed
anchor build, so the ratios stay comparable. The anchor is the one earlier backfill records on this machine used, else
main's tip; `--anchor` picks another. Commits already measured in full against that anchor with the same era module are
skipped, so a stopped backfill resumes even after main moved, and fixing an era module measures its commits again.
A commit that failed to build, or had a benchmark fail, is not tried again unless you pass `--retry-failed`. `pnpm
bench` and `bench:compare` always build the commits they are given again if an earlier build failed. `--dry-run` lists the commits, `--commits a,b,c` picks
them, `--every` and `--since` thin them out. Progress goes to `.bench/logs/backfill.log`.

Old commits have neither the shared harness nor today's API. The suite never changes per commit; instead each era of
the repository has a module in `scripts/bench/eras/` (the current one is in `scripts/bench/eras.mjs`) that
knows how to install and build that era and adds a small harness page that mounts the editor the way that era's
demo did. Commits older than the oldest era are skipped. To check an era module on one commit:

```bash
node scripts/bench/try_era.mjs scripts/bench/eras/<era>.mjs <commit>
```

## Changing the suite

Changing what a benchmark does changes its numbers. When you do, bump `SUITE_VERSION` in `scripts/bench/suite.js`;
the history page shows the latest version only, and the backfill measures commits again for the new version. Adding a
metric needs no bump. Keep the suite free of imports and of API calls an older era can't bridge: era differences
belong in the harness (`ops`, `prepare_document`), never in the suite.

For measurements the suite doesn't cover (the layout cost of one CSS change, the cause of a regression), see
`packages/demo-shared/src/perftest/MEASURING.md`.
