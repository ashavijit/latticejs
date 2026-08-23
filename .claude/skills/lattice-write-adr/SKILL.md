---
name: lattice-write-adr
description: Use when a LatticeJS change needs an architecture decision recorded or proposed — "write an ADR", "record this decision", "propose changing CANON", "why did we decide X", "supersede ADR 0004", "we need a new DI scope / new public package / new runtime dependency / new decorator / change an error code", or any PR that touches docs/CANON.md, a public API shape, a dependency, or a cross-package boundary. Covers when an ADR is mandatory, claiming the next number, the template, writing Alternatives honestly, updating the ADR index, and the CANON edit that is legal only on acceptance.
---

# Write or supersede a LatticeJS ADR

The authority for format and lifecycle is [`docs/adr/README.md`](../../../docs/adr/README.md).
Read it before writing. This skill is the procedure and the judgement calls it does not spell out.

## Step 1 — Confirm an ADR is actually required

Mandatory (reviewers reject the PR without one, and there is no "write it after" path):

| Trigger | Concrete examples |
| --- | --- |
| Any change to `docs/CANON.md` | a sixth DI scope, a different default HTTP adapter, moving a phase-3 item into phase 1 |
| Any public API shape | new decorator, new `defineX()`, a changed `*Node`/`*Edge` field, a renamed export, a changed error code |
| Any new dependency | any runtime dependency in any package (`core` must stay at zero); any devDependency that changes the toolchain |
| Any cross-package boundary change | `devtools` importing `http`, a new `@latticejs/data` subpath, promoting an adapter into the six, a new peer dependency |

Not required: bug fixes, refactors under `src/internal/`, tests, doc edits, adapter internals that
touch no public type, perf work that leaves signatures and graph nodes identical.

Unsure? Ask: *would a competent contributor in six months ask "why on earth is it like this?"* If
yes, write it. If the answer is "because CANON §N already says so", you do not need an ADR — you
need to cite CANON §N in the PR description.

**One ADR, one decision.** If the draft has two "Decision" paragraphs, it is two ADRs.

## Step 2 — Claim the next number

Numbers are claimed by **merge order**, not branch creation. Take the next free one:

```bash
ls docs/adr | grep -E '^[0-9]{4}-' | sort | tail -1
# 0007-http-adapter-abstraction.md   → yours is 0008
```

Filename: `NNNN-kebab-case-title.md`, four digits, zero-padded. The title is a short noun phrase
naming the **decision**, not the question: `0008-tenant-scope-eviction-policy.md`, never
`0008-how-should-tenants-be-evicted.md`. If another ADR merges first, rebase and renumber — the
number is permanent afterwards, and a superseded ADR keeps its number and its file forever.

## Step 3 — Copy the template

The template lives in [`docs/adr/README.md`](../../../docs/adr/README.md) under `## Template`, inside
a fenced ```` ```markdown ```` block. Copy it **verbatim** into the new file, then fill it in. Do not
re-type it from memory and do not drop sections — `Consequences → Negative` and
`Alternatives considered` are the two sections reviewers read first.

Section-by-section, what "filled in properly" means:

- **Header line** — one imperative sentence: "Evict tenant containers with an LRU bounded by
  `maxTenants`, defaulting to 512." Not "This ADR discusses tenant eviction."
- **Status line** — `**Status:** Proposed · **Owner:** core team · **Last updated:** YYYY-MM-DD`,
  then the metadata bullets (`Status`, `Date`, `Deciders`, `Affects: CANON §N, @latticejs/<pkg>`).
- **Context** — forces, fixed constraints, and numbers. Name packages and file paths. State what
  happens if we do nothing. Readable by someone who has never opened the repo.
- **Decision** — a rule someone can implement from, with the API shape if it has one. Samples must
  be valid against CANON §4/§5: TC39 standard decorators, `@Injectable({ deps: [...] })` or
  `static deps` or `inject:`, **no parameter decorators**, no `reflect-metadata`,
  `container.resolve()`, `defineX()` factories, `kebab-case.ts` paths.
- **Consequences** — Positive gives the mechanism, not the adjective. **Negative must not be empty**;
  if you cannot name a cost, you have written an announcement, not a decision. Neutral is what
  reviewers and users must now know.
- **References** — CANON section, the sibling plan/package docs, benchmarks, external links.

## Step 4 — Write Alternatives honestly

This is where ADRs rot. The rules:

1. **Every option someone will propose in review gets a heading**, including "do nothing" when doing
   nothing was viable. If a reviewer names an option the ADR does not list, the ADR is incomplete.
2. **Describe it as its advocate would**, in two or three sentences. An alternative written as a
   straw man is worse than an omitted one, because it forecloses the argument dishonestly.
3. **`Why rejected:` must be falsifiable** — a fact someone could disprove with a measurement or a
   citation.

| Bad rejection | Good rejection |
| --- | --- |
| "Too complex." | "Requires the container to re-resolve on every request; `di-resolve.bench.ts` shows 3.4× cost at 100 providers, which spends the entire 15% HTTP budget (CANON §16)." |
| "Not idiomatic." | "Needs `emitDecoratorMetadata`, which contradicts CANON §4 and breaks under `isolatedModules`." |
| "We prefer X." | "Adds a 12 kB runtime polyfill to a package with a zero-dependency budget (CANON §16)." |
| "Doesn't scale." | "Serializes tenant state into `graph.json`, which CANON §3 requires to be identical across runs; the graph would change per deployment." |

4. If an alternative is better on some axis, **say so** and say which axis you chose to lose. An ADR
   whose alternatives are all obviously terrible is a decision that was never really made.

## Step 5 — Update the index

Add a row to the `## Index` table at the bottom of `docs/adr/README.md`, in number order:

```md
| [0008](0008-tenant-scope-eviction-policy.md) | Tenant scope eviction policy | Proposed | 2026-08-22 |
```

Flip `Proposed` → `Accepted` (or `Rejected`) in **both** the ADR's status line and this row when the
decision lands. A `Proposed` ADR must be resolved within 14 days of its PR opening; stale ones are
closed as `Rejected` with a one-line reason and kept on disk.

## Step 6 — Update CANON, and only on acceptance

```text
ADR Proposed  →  do NOT touch docs/CANON.md
ADR Accepted  →  edit docs/CANON.md in the SAME PR that flips the status
```

Rules for the CANON edit:

- Change only the sentences the ADR decides. Do not tidy neighbouring prose in the same commit —
  reviewers must be able to diff the rule against the ADR.
- Bump `Last reviewed:` at the top of CANON to the acceptance date.
- Add the ADR link next to the changed rule when the rule is non-obvious.
- If the ADR changes a public API shape, the PR also needs a changeset and the matching
  `docs/packages/*.md` update (CANON §16). See [`lattice-release`](../lattice-release/SKILL.md).
- Never edit CANON as a side effect of an unrelated task. If you are here because a task "needed"
  CANON to say something different, stop and propose the ADR instead.

## Step 7 — Superseding an earlier ADR

Reversals are new ADRs, never edits. On an `Accepted` ADR the only legal edits are: the `Status`
line, a meaning-preserving typo fix, and a new link under `References`.

The superseding ADR must, in one PR:

- [ ] link the ADR it replaces in its own `Context`;
- [ ] state plainly **what changed in the world** — a benchmark, a Node release, a bug we shipped —
      to justify the reversal. "We changed our minds" is not a reason; "Node 24 makes
      `AsyncLocalStorage` 4× cheaper, removing the cost that drove 0005" is;
- [ ] set the old ADR's status to `Superseded by 00NN`;
- [ ] update both rows in the index table;
- [ ] re-edit CANON to match the new decision.

The losing arguments stay on disk. A repository where every ADR is currently correct is one that has
been quietly rewriting its own history.

## Checklist

- [ ] The change genuinely hits a Step 1 trigger; one decision, one ADR.
- [ ] Number is the next free one; filename is `NNNN-kebab-case-noun-phrase.md`.
- [ ] Template copied verbatim from `docs/adr/README.md`; no section deleted.
- [ ] `Consequences → Negative` is non-empty and specific.
- [ ] Every alternative a reviewer would raise has a heading and a falsifiable `Why rejected:`.
- [ ] Every TypeScript sample compiles under `strict: true` with `experimentalDecorators: false`,
      uses `deps`/`static deps`/`inject:` — never a parameter decorator.
- [ ] Index table row added; status matches the ADR's own status line.
- [ ] `docs/CANON.md` edited **only** if the ADR is `Accepted`, in the same PR, minimal diff,
      `Last reviewed:` bumped.
- [ ] Changeset present if any public API shape moved.
- [ ] If superseding: old ADR's status flipped, both index rows updated, world-change stated.
