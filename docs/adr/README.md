# Architecture Decision Records

How LatticeJS records the decisions that are expensive to reverse, and the template every ADR must follow.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## What an ADR is

An Architecture Decision Record is a short, immutable document that captures **one** architectural
decision, the forces that produced it, and what the project gave up to get it. It is written at the
moment the decision is made, not reconstructed afterwards.

An ADR is not a design doc, a spec, or a tutorial. Those live in [`docs/plan/`](../plan/00-overview.md),
[`docs/packages/`](../packages/core.md) and [`docs/guides/`](../guides/CODEGUIDE.md) respectively. An ADR
answers exactly one question: **why did this go the way it went, and what did we reject?**

The relationship to [`CANON.md`](../CANON.md) is strict:

```text
ADR (Accepted)  ──writes──▶  CANON.md   ──constrains──▶  docs/ · packages/ · adapters/
     ▲                                                            │
     └──────────────── a change here requires ────────────────────┘
```

CANON states *what* the rule is. The ADR states *why*, and is the only legal way to change CANON.

---

## When an ADR is required

An ADR is **mandatory** before merging any change that falls into one of these four categories.
Reviewers reject the PR without one; there is no "we'll write it after" path.

| Trigger | Examples |
| --- | --- |
| **Any change to `CANON.md`** | Adding a sixth DI scope, changing the default HTTP adapter, moving a phase-2 item into phase 1 |
| **Any public API shape** | A new decorator, a new `defineX()` factory, a change to a `*Node` type in the graph, renaming an exported symbol, changing an error code |
| **Any new dependency** | Any runtime dependency in any package (`core` must stay at zero); any new devDependency that changes the toolchain, e.g. swapping tsup for unbuild |
| **Any cross-package boundary change** | Letting `devtools` import `http`; adding a subpath export to `@latticejs/data`; promoting an adapter into the six; adding a peer dependency between packages |

An ADR is **not** required for: bug fixes, internal refactors under `src/internal/`, test additions,
documentation edits, adapter-internal changes that touch no public type, or performance work that
leaves signatures and graph nodes identical.

If you are unsure, the test is: *would a competent contributor six months from now ask "why on earth
is it like this?"* If yes, write the ADR.

---

## Lifecycle

```text
   ┌──────────┐   review + merge    ┌──────────┐
   │ Proposed │ ──────────────────▶ │ Accepted │
   └────┬─────┘                     └────┬─────┘
        │                                │
        │ rejected                       ├──────────────▶ ┌────────────┐
        ▼                                │  new ADR       │ Superseded │
   ┌──────────┐                          │  replaces it   │  by NNNN   │
   │ Rejected │                          │                └────────────┘
   └──────────┘                          │
     (kept, never deleted)               └──────────────▶ ┌────────────┐
                                            feature          │ Deprecated │
                                            removed          └────────────┘
```

| Status | Meaning | Who sets it |
| --- | --- | --- |
| `Proposed` | Open for debate. The PR that introduces it is the debate thread. | Author |
| `Accepted` | Merged. Binding on all code and docs. CANON updated in the same PR. | Two core-team approvals |
| `Rejected` | Considered and declined. Kept in the tree so the argument is not relitigated. | Two core-team approvals |
| `Superseded by NNNN` | A later ADR reverses or replaces it. | The superseding ADR's PR |
| `Deprecated` | The thing it decided no longer exists; nothing replaced it. | Core team |

A `Proposed` ADR must be resolved within **14 days** of its PR opening. Stale proposals are closed as
`Rejected` with a one-line reason so the branch does not rot.

### Immutability

**An `Accepted` ADR is immutable.** After merge, the only legal edits are:

1. Changing the `Status` line to `Superseded by 00NN` or `Deprecated`.
2. Fixing a typo that does not change meaning.
3. Adding a link under `References`.

Everything else — a changed rationale, a new consequence you discovered in production, a softened
trade-off — is a **new ADR** that supersedes the old one. The superseding ADR must:

- link back to the ADR it replaces in its `Context`,
- state plainly what changed in the world to justify the reversal, and
- update `Status` on the old ADR and the index table below, in the same PR.

We keep the losing arguments on disk. A repository where every ADR is currently correct is a
repository that has been quietly rewriting its own history.

---

## Numbering and file naming

- Four-digit, zero-padded, monotonically increasing: `0001`, `0002`, … `0042`.
- Numbers are **claimed by merge order**, not by branch creation. If two PRs race, the second rebases
  and renumbers. There is no reserved-number registry.
- Filename: `NNNN-kebab-case-title.md` — e.g. `0002-standard-decorators-no-reflect-metadata.md`.
- The number is permanent. A superseded ADR keeps its number and its file; it is never renumbered,
  never deleted, and never moved out of this directory.
- Titles are short noun phrases describing the decision, not the problem: `six-package-boundary`,
  not `how-many-packages-should-we-have`.

To start one, copy the template below to the next free number, or run:

```bash
lattice generate adr "http adapter abstraction"
# ✓ created docs/adr/0007-http-adapter-abstraction.md
```

---

## Template

Copy everything between the rules, verbatim.

---

```markdown
# NNNN. Title In Sentence Case

One-line statement of the decision, in the imperative: "Target TC39 standard decorators and drop reflect-metadata."

**Status:** Proposed · **Owner:** core team · **Last updated:** YYYY-MM-DD

- **Status:** Proposed | Accepted | Rejected | Superseded by 00NN | Deprecated
- **Date:** YYYY-MM-DD
- **Deciders:** core team
- **Affects:** CANON §N, `@latticejs/<package>`

## Context

The forces at play. What problem exists, what constraints are fixed (Node version, TypeScript
version, quality bars from CANON §16), what we measured, and what happens if we do nothing. Be
concrete: name the packages, the file paths, the benchmark numbers. This section must be readable
by someone who has never seen the codebase.

## Decision

What we are doing, stated as a rule someone can implement from. Include the API shape if the
decision has one. TypeScript samples must be valid against CANON: standard decorators, explicit
`deps`/`inject` arrays, no `reflect-metadata`, `container.resolve()`, `defineX()` factories,
kebab-case file paths.

## Consequences

### Positive

- What gets better, with the mechanism, not the adjective.

### Negative

- What gets worse. This section must not be empty. If a decision has no downside it was not a
  decision.

### Neutral

- What changes shape without getting better or worse: things reviewers and users must now know.

## Alternatives considered

### A. <Name of the alternative>

What it is, in two or three sentences. Then:

**Why rejected:** the specific, falsifiable reason. "Too complex" is not a reason; "adds a 12 kB
runtime polyfill to a package with a zero-dependency budget (CANON §16)" is.

### B. <Name of the alternative>

...

## References

- [CANON §N](../CANON.md)
- [Sibling doc](../plan/01-architecture.md)
- External links, issues, benchmarks
```

---

## Index

| # | Title | Status | Date |
| --- | --- | --- | --- |
| [0001](0001-six-package-boundary.md) | Six package boundary | Accepted | 2026-08-22 |
| [0002](0002-standard-decorators-no-reflect-metadata.md) | Standard decorators, no reflect-metadata | Accepted | 2026-08-22 |
| [0003](0003-application-graph-as-ir.md) | Application Graph as the intermediate representation | Accepted | 2026-08-22 |
| [0004](0004-dual-authoring-api.md) | Dual authoring API: decorators and `defineX()` | Accepted | 2026-08-22 |
| [0005](0005-di-scopes-and-resolution.md) | Five DI scopes and static resolution rules | Accepted | 2026-08-22 |
| [0006](0006-own-schema-core-with-standard-schema-bridge.md) | Own schema core with a Standard Schema bridge | Accepted | 2026-08-22 |
| [0007](0007-http-adapter-abstraction.md) | Own router, abstracted HTTP server | Accepted | 2026-08-22 |

---

## Review checklist

Before requesting review on an ADR PR, confirm:

- [ ] The `Consequences → Negative` section is non-empty and specific.
- [ ] Every alternative has a falsifiable rejection reason.
- [ ] Every TypeScript sample compiles under `strict: true` with `experimentalDecorators: false`.
- [ ] `CANON.md` is updated in the same PR if the ADR changes a canonical rule.
- [ ] The index table above has a new row.
- [ ] If this supersedes an earlier ADR, that ADR's `Status` line is updated in this PR.
- [ ] A changeset exists if any public API shape moved (CANON §16).

## References

- [CANON.md](../CANON.md) — the decisions these ADRs produce
- [Plan overview](../plan/00-overview.md)
- [Code guide](../guides/CODEGUIDE.md)
- [Contributing](../guides/CONTRIBUTING.md)
