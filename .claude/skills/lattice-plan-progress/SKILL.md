---
name: lattice-plan-progress
description: Use when working from the LatticeJS phase plans or reporting progress on them — "implement P1-07", "what's next in phase 1", "tick the checkboxes", "mark this work package done", "update the plan", "how much of phase 1 is left", "does this meet the exit criteria", "add a work package", "this task is bigger than the plan says". Covers finding a work package by id in docs/plan/03-phase-1-mvp.md and its siblings, verifying exit criteria before ticking, editing checkboxes safely, keeping the phase exit checklist honest, and choosing between a new work package and an ADR.
---

# Work from the LatticeJS phase plans

The plans are the implementation queue. They are also the progress record, so a tick is a claim
someone else will rely on. Never tick a box you have not verified.

| Phase | File | Ids |
| --- | --- | --- |
| 1 — MVP | [`docs/plan/03-phase-1-mvp.md`](../../../docs/plan/03-phase-1-mvp.md) | `P1-01` … `P1-26` |
| 2 — Platform | [`docs/plan/04-phase-2.md`](../../../docs/plan/04-phase-2.md) | `P2-01` … `P2-13` |
| 3 — Distributed | [`docs/plan/05-phase-3.md`](../../../docs/plan/05-phase-3.md) | `P3-xx` |
| Milestones & exit criteria | [`docs/plan/02-roadmap.md`](../../../docs/plan/02-roadmap.md) | `M1` … `M4.x` |

## Step 1 — Find the work package

```bash
grep -n "^### P1-07" docs/plan/03-phase-1-mvp.md          # jump to one package
grep -n "^### P[0-9]-" docs/plan/*.md                     # index of every package
grep -rn "P1-07" docs/plan/ docs/packages/                # everything that references it
```

Read the whole `### P1-NN` block before writing code: **Goal**, **Size**, **Depends on**, the file
list, the public API block, the test list, and any `Acceptance:` bullets. Then check the critical
path in `§3` of the phase-1 plan — if your package has an unfinished dependency, implementing it now
produces rework, so say so and pick the unblocked package instead.

The API blocks in the plan are normative. If you are about to write a signature that differs from the
one in the plan, that is a plan change (Step 5), not an implementation detail.

## Step 2 — Implement against the file list, not against the goal

The file lists are exact paths and they encode CANON §18: `kebab-case.ts`, one primary export per
file, `index.ts` re-exports only, internals under `src/internal/`. Create the files the plan names,
with the names the plan gives them. If a file in the list turns out to be unnecessary, do not
silently drop it — untick nothing, and add one line under the package saying why it was folded into
its neighbour.

Tests listed under a work package are part of that package, not follow-up work. See
[`lattice-test-suite`](../lattice-test-suite/SKILL.md) for how to write them.

## Step 3 — Verify before ticking

A checkbox is ticked only when it is independently verifiable. Verification by category:

| Box | Verified by |
| --- | --- |
| A file in the **Files** list | The file exists at that exact path **and** is exported/reachable **and** the package still builds: `pnpm build --filter @latticejs/<pkg>` |
| A **Tests** bullet | That test file exists and passes: `pnpm vitest run <path>` — a skipped or `.todo` test is not a pass |
| An **Acceptance** bullet | The named command produces the named result; paste the real output into the PR description |
| A perf bullet | `pnpm bench` plus `scripts/bench-compare.ts` under the stated budget, not a local one-off timing |
| A doc bullet | The doc exists, opens with the H1 + purpose + status line, and cross-links its siblings |

Run this before ticking anything in a package:

```bash
pnpm lint && pnpm typecheck && pnpm vitest run packages/<pkg> && pnpm boundary
```

Then tick with an exact-string edit, one box at a time:

```md
- [ ] `container.ts` — the `Container` implementation
- [x] `container.ts` — the `Container` implementation
```

Never bulk-tick with `sed`/`awk` across a file: the plans contain hundreds of identical-looking
boxes, and a broad substitution silently marks work nobody did. Never tick a box in a *different*
work package because it "looks done" — verify it under its own criteria or leave it.

Partial credit does not exist. If four of five test bullets pass, tick four and leave the fifth,
rather than ticking the work package's heading in a summary.

## Step 4 — Closing out a work package

A `P1-NN` is done when every box under it is ticked and its `Acceptance:` bullets hold. When you
close one:

1. Re-read its **Depends on** consumers (`grep -n "Depends on:.*P1-07" docs/plan/03-phase-1-mvp.md`)
   and note in the PR which packages are now unblocked.
2. Check the milestone in [`02-roadmap.md`](../../../docs/plan/02-roadmap.md): if this was the last
   package of `M1`/`M2`/`M3`, verify the milestone's own exit criteria before claiming it.
3. Update the **phase exit checklist** (`§9` in the phase-1 plan) only for items this package
   genuinely satisfies.

### Keeping the phase exit checklist honest

The exit checklist is the release gate for `1.0.0-alpha.1`, so it is the place where optimism does
the most damage. Rules:

- Every item is either **measured** or **unticked**. "Cold start < 100 ms" is ticked when
  `benchmarks/cold-start` reports p95 < 100 ms in CI on `main` — not when it was fast on a laptop.
- Never reword an exit item to make it true. Changing "byte-identical `graph.json`" to
  "structurally equivalent" is a CANON §4 change and needs an ADR.
- Never delete an item because it slipped. Move it: strike nothing, leave it unticked, and record
  the slip in the PR description and in the milestone table.
- If an item becomes untrue later (a regression lands), **untick it** in the same PR that lands the
  regression, or fix the regression. A permanently green checklist over a red `main` is worse than
  no checklist.
- Progress reporting uses the real counts, never an estimate:

  ```bash
  echo "done: $(grep -c '^- \[x\]' docs/plan/03-phase-1-mvp.md) / open: $(grep -c '^- \[ \]' docs/plan/03-phase-1-mvp.md)"
  grep -n "^- \[ \]" docs/plan/03-phase-1-mvp.md | sed -n '1,20p'   # what is actually left
  ```

## Step 5 — New work package, or ADR?

Reality diverges from the plan constantly. The choice is about *what kind* of divergence it is:

| Situation | Action |
| --- | --- |
| Work the plan forgot, inside an existing decision (a missing file, a missing test, an extra rule) | Add boxes to the existing `P1-NN` |
| A coherent new chunk of work inside the phase's scope | Add a new work package with the next free id |
| The work package is much larger than its **Size** | Split it: keep `P1-NN`, add `P1-NNa`/`P1-NNb` with the same Depends-on, and say why in one sentence |
| A file or API in the plan turns out to be wrong but the decision behind it stands | Edit the plan block, note the change in the PR description |
| The change contradicts a public API shape, a CANON rule, the package boundary, or a graph node type | **ADR first** — [`lattice-write-adr`](../lattice-write-adr/SKILL.md). Do not edit the plan until it is Accepted |
| The work belongs to a later phase | Add it to that phase's plan, do not smuggle it into this one |

Adding a work package — the shape must match its siblings exactly:

```md
### P1-27 — Route-level response DTO inference

**Goal:** one sentence saying what exists afterwards that does not exist now.

**Size:** S · **Depends on:** P1-17

Files (`packages/http/src/binding/`):

- [ ] `infer-response.ts` — `inferResponseSchema(handler): string | null`

Tests (`packages/http/test/binding/`):

- [ ] `infer-response.test.ts` — a handler returning a DTO-shaped literal records the schema id

Acceptance:

- [ ] `lattice routes` shows the response schema id for every route in `examples/rest-api`.
```

Ids are monotonic and never reused: take the next free number in that phase's file
(`grep -n "^### P1-" docs/plan/03-phase-1-mvp.md | tail -1`). If two branches race, the second
renumbers. Also update the critical-path diagram in `§3` when the new package sits on it, and the
12-week sequencing table in `§7` when it changes the schedule.

**Never silently rescope.** Shrinking a work package to match what you built, deleting its
inconvenient test bullets, or moving an acceptance clause to "phase 2" without an entry in the
stubs table (`§8`) is the one failure mode this skill exists to prevent.

## Checklist

- [ ] The work package was read in full, including **Depends on** and the critical path.
- [ ] Files created at the exact paths named, with the plan's exact signatures.
- [ ] Every tested box actually ran: `pnpm vitest run <path>` green, no `.skip`, no `.todo`.
- [ ] `pnpm lint && pnpm typecheck && pnpm boundary` green for the touched packages.
- [ ] Boxes ticked one at a time by exact-string edit; nothing bulk-substituted.
- [ ] Nothing ticked outside the work package being closed.
- [ ] Phase exit checklist updated only where measured; nothing reworded or deleted to fit.
- [ ] Divergence handled per the Step 5 table — new boxes, a new `P<phase>-NN`, or an ADR.
- [ ] `docs/CANON.md` untouched (a phase's own exit checklist requires this).
