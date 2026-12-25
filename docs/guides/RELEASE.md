# Versioning and Release

How LatticeJS versions, changelogs, publishes, deprecates and — when necessary — un-publishes what it ships.

**Status:** Draft · **Owner:** core team · **Last updated:** 2026-08-22

---

## 0. The two rules

1. **The six core packages plus the `latticejs` meta-package always share one version number.**
   `latticejs-core@1.4.0` and `latticejs-http@1.4.0` are compatible by construction. There is no
   compatibility matrix, and there never will be.
2. **Adapters version independently and are pinned by a peer range.** An adapter release must never
   force a core release, and a core release must never force an adapter release.

Everything below is machinery in service of those two rules.

Related: [Contributing](./CONTRIBUTING.md) · [Testing](./TESTING.md) ·
[Repo structure §8](../plan/07-repo-structure.md#8-release-flow-changesets-with-fixed-versioning) ·
[Roadmap](../plan/02-roadmap.md) · [CANON §15](../CANON.md#15-toolchain--fixed)

---

## 1. What gets published

| Package | Versioning | Peer ranges |
| --- | --- | --- |
| `latticejs-core` | fixed lockstep | — |
| `latticejs-http` | fixed lockstep | — |
| `latticejs-data` | fixed lockstep | — |
| `latticejs-events` | fixed lockstep | — |
| `latticejs-devtools` | fixed lockstep | — |
| `latticejs-cli` | fixed lockstep | — |
| `latticejs` (meta) | fixed lockstep | — |
| `latticejs-adapter-*` | independent semver | `"latticejs-<pkg>": ">=X.0.0 <Y.0.0"` |

Not published, ever: `examples/*`, `benchmarks`, anything under `packages/*/src/internal/`.
They are marked `"private": true` and listed in the changeset `ignore` array.

### 1.1 Fixed, not linked

```jsonc
// .changeset/config.json
{
  "fixed": [[
    "latticejs-core", "latticejs-data", "latticejs-http",
    "latticejs-events", "latticejs-devtools", "latticejs-cli", "latticejs"
  ]],
  "linked": [],
  "ignore": ["latticejs-example-*", "latticejs-benchmarks"]
}
```

`fixed` means all seven publish on every release with the same version, **even when a package has
no changes**. The cost is a handful of no-op publishes per release. The benefits, in order of how
much they matter:

- A user never reads a compatibility table. `pnpm add latticejs-core@1.4.0 latticejs-http@1.4.0`
  is always right.
- No internal semver ranges to reason about in a PR. `workspace:*` everywhere internally, resolved
  to the concrete version at publish.
- A bug report that says "1.4.2" fully identifies the code, across all six packages.
- `lattice doctor` can flag version skew with a single equality check.

A `major` changeset on any of the six majors **all** of them. That is the point of `fixed`; do not
try to escape it later by converting the group to `linked`. Reversing this needs an ADR.

### 1.2 Adapters and peer ranges

```jsonc
// adapters/postgres/package.json
{
  "name": "latticejs-adapter-postgres",
  "version": "0.3.1",
  "peerDependencies": { "latticejs-data": ">=1.0.0 <2.0.0" },
  "devDependencies": { "latticejs-data": "workspace:*" },
  "dependencies": { "pg": "^8.13.0" }
}
```

Rules:

- An adapter declares the package it adapts as a **peer**, never a dependency. A dependency would
  let a user end up with two copies of `latticejs-data` and two DI registries — a failure mode
  whose symptom is "my provider resolves to a different instance" and whose diagnosis costs a day.
- The range is always `>=X.0.0 <(X+1).0.0` — one major, open minor. Narrowing to a minor
  (`>=1.4.0`) is allowed only when the adapter genuinely requires an API added in `1.4.0`, and the
  PR says which API.
- The `boundary` CI job fails any adapter whose peer range does not cover the current workspace
  version, and any adapter that lists a core package under `dependencies`.
- Adapters may reach `1.0.0` independently. `latticejs-adapter-fastify@2.0.0` against
  `latticejs-http@1.x` is legal and expected.

---

## 2. The Changesets workflow, step by step

### Step 1 — Write the change

Code, tests, docs. A public API change requires a doc update in the same PR
([CANON §16](../CANON.md#16-quality-bars-non-negotiable)); CI enforces it.

### Step 2 — Add the changeset

```bash
pnpm changeset
```

Answer three prompts:

1. **Which packages changed?** Select the ones you actually edited. Because the group is `fixed`,
   selecting one bumps all seven — you still select accurately, because the *changelog entry* is
   written under each selected package.
2. **What bump?** See §2.1.
3. **Summary?** This is user-facing release-note copy. See §2.2.

The result is a file like `.changeset/olive-pandas-clap.md`:

```md
---
"latticejs-core": minor
"latticejs-devtools": minor
---

Scope-widening errors now name the offending constructor parameter and its position, so
`LATTICE_SCOPE_WIDENING` points at `UserService(arg 1: RequestContext)` instead of at the class.
`lattice doctor` shows the same detail under the `scope-widening` rule.
```

Commit it **with** the code. A changeset added in a follow-up PR loses the association between the
change and its note, and reviewers stop being able to check the note against the diff.

### Step 3 — Open the PR

The `changeset` CI gate fails the PR when a file under `packages/*/src/**` that is reachable from
an `index.ts` changed and no `.changeset/*.md` was added. To decline deliberately — a pure
refactor, a test-only change, a docs fix — add an **empty** changeset:

```bash
pnpm changeset --empty
```

An empty changeset is a claim that the change is invisible to users. Reviewers check that claim.

### Step 4 — Merge to `main`

`release.yml` runs `changesets/action`, which opens or updates the **Version Packages** PR:

- bumps all seven fixed packages to the same next version
- rewrites each `CHANGELOG.md` from the accumulated changeset summaries
- deletes the consumed `.changeset/*.md`
- rewrites `workspace:*` to the concrete version through `publishConfig`

This PR sits open and accumulates. It is the release candidate, always visible, always current.

### Step 5 — Merge the Version Packages PR

That merge is the release. `release.yml` then runs:

```bash
pnpm turbo run build && pnpm changeset publish
```

which publishes all seven to npm with provenance (§8), pushes the `v1.4.0` git tag plus per-package
tags, and creates the GitHub release from the aggregated changelog.

### Step 6 — Adapters

Identical flow, separate changesets, independent versions, no lockstep. An adapter release does not
open or block the core Version Packages PR.

```text
feature PR ──┐
feature PR ──┼─► main ──► "Version Packages" PR ──► merge ──► npm + tags + GH release
feature PR ──┘             (auto-maintained)                        │
                                                                    └─► docs site deploy
```

### 2.1 Choosing the bump

| Bump | Use when | Examples |
| --- | --- | --- |
| `patch` | Behaviour was already documented this way and did not match | Bug fix, error-message improvement, perf work with no API change, dependency bump inside a package that has dependencies |
| `minor` | New surface, existing surface unchanged | New decorator, new `defineX()` option, new doctor rule, new DTO combinator, new CLI flag, new graph node field |
| `major` | Existing correct code stops working or changes meaning | Removed export, changed function signature, changed default, changed graph node id format, changed wire error shape, raised Node floor |

Grey areas, decided:

- **A new graph node field is `minor`.** Consumers read the graph; adding a field is additive.
  **Renaming or removing one is `major`** — `dist/graph.json` is a public artifact.
- **A new `LATTICE_*` error code is `minor`. Changing an existing code is `major`** and is in fact
  forbidden: [CANON §18](../CANON.md#18-naming-and-style-rules) says error codes never change once
  shipped. The escape is to add a new code and deprecate the old one.
- **Tightening validation is `major`** even though it "fixes a bug", because input that used to be
  accepted now throws. Ship it behind an option in a minor, flip the default in the next major.
- **A performance regression fixed by changing an API is `major`.** Performance is not a licence.

### 2.2 What a good changeset message looks like

The summary lands verbatim in `CHANGELOG.md` and in the GitHub release. It is read by someone
deciding whether to upgrade, at speed, six months from now.

Rules:

- **Present tense, user's perspective, states the new behaviour.** Not what you did to the code.
- **One to three sentences.** A `major` also states the migration, in code, in the same block.
- **Name the actual symbols** — `container.resolve`, `LATTICE_SCOPE_WIDENING`, `dto().refine()`.
- **No issue numbers as the whole message.** The changelog generator appends the PR link itself.

| ❌ Rejected | ✓ Accepted |
| --- | --- |
| `Refactor container internals` | `Provider resolution no longer allocates a closure per resolve, cutting singleton resolution from 180 ns to 41 ns.` |
| `fix bug` | `Fixed a crash when a dynamic module was imported twice with different options; the second import now produces a distinct module id instead of overwriting the first.` |
| `Add feature` | `Added \`dto().refine(fn, message)\` for cross-field validation. Refinements run after field parsing and report through the same \`details\` array as built-in rules.` |
| `Update deps` | `Bumped the minimum Node version to 20.11 to use \`AsyncLocalStorage.enterWith\` without the shim.` |
| `BREAKING: change API` | See the `major` template below. |

A `major` changeset is a migration note:

~~~md
---
"latticejs-core": major
---

`Application.create()` now returns a frozen `Application` whose `graph` cannot be mutated after
bootstrap. Code that patched `app.graph.providers` at runtime will now throw
`LATTICE_GRAPH_FROZEN`.

Migration — register the provider through a module instead:

```ts
// before
app.graph.providers.push(myProviderNode)

// after
@Module({ providers: [{ provide: MY_TOKEN, useValue: myValue }] })
class MyModule {}
```
~~~

---

## 3. Branch model

Trunk-based, with one long-lived branch per released major once 1.0 exists.

```text
main ────●────●────●────●────●────●────●────●──►   always releasable
          \        /      \        /
           ●──────●        ●──────●                short-lived feature branches
                                    \
release/1.x ─────────────────────────●────●──►     created at 2.0.0; patches only
```

| Branch | Purpose | Who writes to it | Lifetime |
| --- | --- | --- | --- |
| `main` | Trunk. Every merge is releasable. Protected: 1 approval, all required CI green, linear history, no force push. | Squash-merges from PRs only | forever |
| `feat/<scope>-<slug>`, `fix/<scope>-<slug>`, `docs/<slug>`, `chore/<slug>` | One unit of work | the author | **< 5 days**; rebase on `main`, never merge `main` into it |
| `changeset-release/main` | Machine-owned Version Packages PR | `changesets/action` only — never push to it by hand | until the release merges |
| `release/<major>.x` | Backport line for the previous major, created **only** when a new major ships | maintainers, cherry-picks only | until that major is end-of-life |

Rules:

- **Squash merge only.** One commit on `main` per PR, and its subject is the PR title, which must
  be a Conventional Commit (see [CONTRIBUTING §5](./CONTRIBUTING.md)).
- **No merge commits into feature branches.** Rebase, so the diff you review is the diff that lands.
- **`main` is never broken.** A red `main` outranks every other task for the person who broke it;
  if it is not green within 30 minutes, revert.
- **Backports are cherry-picks, `patch` only.** A feature never lands on `release/<major>.x`. The
  cherry-pick PR carries its own changeset on that branch.

---

## 4. Release checklist

Run by the release owner (rotating, one per release) before merging the Version Packages PR.

**Pre-flight — on `main`**

- [ ] `main` is green: `lint`, `typecheck`, `test` (Node 20.11 / 22 / 24), `build`, `boundary`, `bench`
- [ ] `pnpm build && pnpm exports` — every subpath in every `exports` map resolves for both ESM and CJS
- [ ] Every `examples/*` builds, boots, answers `curl /health/ready`, and exits 0 on `SIGTERM`
- [ ] Coverage bars met: 90% lines on `core` and `data`, 80% elsewhere ([TESTING §4](./TESTING.md#4-coverage-bars-and-how-they-are-enforced))
- [ ] Benchmarks within budget: cold start < 100 ms, HTTP overhead < 15%, nothing >5% worse than `benchmarks/baselines/main.json`
- [ ] `latticejs-core` still has zero runtime dependencies (`pnpm why` gate)
- [ ] No `any` in the public surface (`api-surface.test-d.ts`)

**Content review — on the Version Packages PR**

- [ ] The computed version matches the intended bump — in particular, no accidental `major`
- [ ] Every changelog entry reads as user-facing copy per §2.2; rewrite weak ones **now**, in this PR
- [ ] Every breaking change has a migration snippet
- [ ] Every deprecation introduced this cycle has a `removeIn` version and appears in §6's table
- [ ] Docs merged for every public API change; the docs site build is green
- [ ] The ADR index has no `Proposed` ADR that this release actually implements

**Publish**

- [ ] Merge the Version Packages PR; watch `release.yml` to completion
- [ ] `npm view latticejs-core version` matches for all seven packages
- [ ] Provenance badge visible on npm for all seven (§8)
- [ ] `pnpm dlx latticejs-cli@latest new smoke-app && cd smoke-app && pnpm dev` works on a clean machine with only Node 20.11+ and pnpm
- [ ] Git tag `v<version>` exists and the GitHub release body is the aggregated changelog

**After**

- [ ] Announce: GitHub release, Discussions post, docs-site version switcher updated
- [ ] `benchmarks/baselines/main.json` refreshed by the automated commit
- [ ] Release owner rotates; open the next release's tracking issue

Target: **under 25 minutes** from merging the Version Packages PR to a verified smoke test. If it
takes longer, the fix is automation, not heroism.

---

## 5. Stability: pre-1.0 and what 1.0 promises

### 5.1 Pre-1.0

Version mapping to phases, from the [roadmap](../plan/02-roadmap.md):

| Version | Phase | dist-tag | Stability |
| --- | --- | --- | --- |
| `0.1.0-alpha` | Phase 1 — foundation | `alpha` | Anything can change in any release. Do not run in production. |
| `0.5.0-beta` | Phase 2 — platform | `beta` | Core DI, module and contract APIs are settled. Breaking changes allowed in a **minor**, always with a changeset migration note and a codemod when mechanical. |
| `0.9.0-rc.1` | Phase 3 — distributed | `rc` | API frozen except for bugs found in the RC. Breaking changes need a maintainer majority and are announced before merge. |
| `1.0.0` | Phase 4 — graph tooling | `latest` | Semver applies in full. |

Under `0.x`, npm semver treats `^0.5.0` as `>=0.5.0 <0.6.0`, so a `minor` is the breaking bump.
That is exactly how we use it: **pre-1.0, breaking changes go in a minor and never in a patch.** A
patch is a bug fix, at every stage of the project.

Explicitly, pre-1.0 we do **not** promise: `graph.json` field stability, adapter interface
stability, CLI output stability, or that a `defineX()` option keeps its name. We do promise, from
`0.5.0-beta`: error codes never change once shipped, the wire error format is fixed, and
`container.resolve()` is `resolve()` forever.

### 5.2 What 1.0 promises

`1.0.0` is a commitment, not a milestone celebration. It means:

1. **Semver, strictly.** No breaking change in a minor or patch. Not for a "small" type change, not
   for a "nobody uses that" export. The public surface is whatever `api-surface.test-d.ts` records,
   and that file is the contract.
2. **The graph is a stable artifact.** `dist/graph.json` node ids, field names and value shapes do
   not change within `1.x`. Additive fields only. Third-party tooling can be built against it.
3. **Error codes are permanent.** Every `code` in `packages/core/src/errors/codes.ts` keeps its
   meaning and its HTTP status for the life of `1.x`. The registry test is append-only.
4. **The wire error envelope is frozen:**
   `{ "error": { "code", "message", "requestId", "details"?, } }`.
5. **Adapter interfaces are stable within a major.** A `latticejs-adapter-*` built against `1.0.0`
   works against every `1.x`. Conformance suites may **add** cases only for behaviour that was
   already required.
6. **Node support.** The floor stays at the version declared in `engines` for the whole major;
   raising it is a major. New Node majors are added to the CI matrix within 60 days of release.
7. **Two-minor deprecation window** (§6) — nothing is removed without having been deprecated for at
   least two minors.
8. **Security patches for the previous major for 12 months** after the next major ships, on
   `release/<major>.x`.

What 1.0 does **not** promise: anything under `src/internal/`, anything not in an `exports` map,
the exact text of a non-error log line, benchmark numbers, or the internal shape of a `TestApplication`
beyond its documented members.

---

## 6. Deprecation policy

### 6.1 The two-minor window

**A deprecated API is removed no earlier than two minor releases after the release that deprecated
it, and only in a major.**

```text
1.4.0   deprecate  →  warning on first use, doc marked, changeset says "deprecated, removeIn 2.0.0"
1.5.0   still works, still warns
1.6.0   still works, still warns          ← window satisfied here (two minors elapsed)
2.0.0   removed                           ← earliest legal removal
```

If the deprecation is introduced in `1.4.0` and `2.0.0` would arrive before `1.6.0`, the removal
waits for `3.0.0`. Time in the window is measured in **released minors, not weeks** — a fast major
cadence must not shorten a user's migration runway.

Every deprecation ships with all five of:

1. A runtime warning through `deprecate()` (§6.2).
2. `@deprecated` in the TSDoc with the replacement and the `removeIn` version, so editors show it.
3. A changeset entry naming the replacement.
4. A row in the deprecation table below.
5. A codemod in `packages/cli/src/codemods/` when the migration is mechanical, runnable as
   `lattice codemod <name>`.

### 6.2 The runtime deprecation helper

```ts
// packages/core/src/internal/deprecate.ts — re-exported from latticejs-core
export function deprecate(options: DeprecationOptions): void

export type DeprecationOptions = {
  what: string          // the exact symbol: "Application.get()"
  since: string         // version that deprecated it: "1.4.0"
  removeIn: string      // version that removes it: "2.0.0"
  use: string           // the replacement, as code: "container.resolve(Token)"
  docs?: string         // optional doc URL
}
```

Usage at the deprecated call site:

```ts
import { deprecate } from "latticejs-core"

/**
 * @deprecated since 1.4.0, removed in 2.0.0. Use {@link Container.resolve} instead.
 */
get<T>(token: Token<T>): Promise<T> {
  deprecate({
    what: "container.get()",
    since: "1.4.0",
    removeIn: "2.0.0",
    use: "container.resolve(Token)",
    docs: "https://latticejs.avijits.in/docs/guides/quickstart",
  })
  return this.resolve(token)
}
```

Behaviour, all of it tested:

- **Warns once per unique `what` per process.** A deprecated call in a request handler must not
  produce one line per request; that trains users to filter our warnings.
- **Writes to `stderr` through the framework logger** at `warn`, with `requestId` and `traceId`
  attached when a context is active.
- **Includes the first user frame** from the stack — the file and line in the *user's* code, not
  ours. A deprecation warning that points at `node_modules/latticejs-core/dist/index.js` is
  useless and counts as a bug.
- **`LATTICE_DEPRECATED=error`** turns every warning into a thrown `LatticeError` with code
  `LATTICE_DEPRECATED_API`, so a team can gate CI on being deprecation-clean.
- **`LATTICE_DEPRECATED=silent`** suppresses output, for teams that have triaged and scheduled the
  work. Never the default.
- `lattice doctor` reports every deprecation triggered during a boot, with its `removeIn`, ordered
  by how soon it disappears.

Sample output:

```text
⚠ LATTICE_DEPRECATED  container.get() is deprecated since 1.4.0 and will be removed in 2.0.0.
                      Use container.resolve(Token) instead.
                      at src/users/user-service.ts:42:18
                      https://latticejs.avijits.in/docs/guides/quickstart
```

### 6.3 Active deprecations

Maintained here and asserted by a test that every `deprecate()` call site in the monorepo has a row.

| API | Deprecated in | Removed in | Replacement | Codemod |
| --- | --- | --- | --- | --- |
| _(none yet — pre-1.0)_ | — | — | — | — |

---

## 7. Canary and `next`

Three dist-tags, and only three.

| dist-tag | Contents | Who should use it |
| --- | --- | --- |
| `latest` | The current stable release | Everyone |
| `next` | Pre-release of the upcoming version | Teams validating a major before it lands |
| `canary` | Every merge to `main`, published automatically | Us, and people reproducing a fix |

### 7.1 Canary

Every merge to `main` publishes `0.0.0-canary-<shortsha>` to the `canary` tag. Version `0.0.0-…`
is deliberate: it can never satisfy a `^1.4.0` range, so a canary cannot be pulled in by accident.

```bash
pnpm dlx pkg-pr-new publish ./packages/*        # PR-scoped preview builds
pnpm add latticejs-core@canary                 # tip of main
pnpm add latticejs-core@0.0.0-canary-a1b2c3d   # a specific merge
```

Canaries are never announced, never supported, and pruned after 30 days.

### 7.2 `next` pre-releases

Used for a major, or for a phase transition such as `0.5.0-beta`.

```bash
# Enter pre-release mode — commit the resulting .changeset/pre.json
pnpm changeset pre enter next

# Normal flow from here. Versions become 2.0.0-next.0, 2.0.0-next.1, …
pnpm changeset
# merge → Version Packages PR → merge → publishes to the `next` dist-tag

# When the major is ready
pnpm changeset pre exit
# the next Version Packages PR produces 2.0.0 on `latest`
```

Rules:

- **`pre.json` lives on `main`.** We do not run a long-lived `next` branch; that is how the two
  diverge and how the major ships with a surprise in it.
- Pre-releases run the **identical** CI gates as stable. A `next` build that skips the bench gate is
  not testing the thing people are validating.
- A major stays on `next` for at least **two weeks** and until at least one non-maintainer has
  reported a successful migration on a real application.
- `latticejs-cli@next` scaffolds against `next` versions, so `lattice new` is testable during the
  pre-release.

---

## 8. Publishing with provenance

Every publish runs through GitHub Actions CI (`publish.yml` for tag-triggered npm publishing starting at `v0.1.0` per [ADR-0008](../adr/0008-unscoped-package-names.md), and `release.yml` for Changesets Version Packages PRs). Both `ci.yml` and `release.yml` also support manual `workflow_dispatch` triggers.

```yaml
# .github/workflows/publish.yml (tag push v* or workflow_dispatch)
permissions:
  contents: write
  id-token: write        # required for provenance

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - run: pnpm verify
      - run: pnpm build
      - run: pnpm -r --filter "./packages/*" --filter "./adapters/*" publish --access public --no-git-checks
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

Non-negotiables:

- **No human ever runs `npm publish` for a `latticejs-*` package.** Publishing happens from
  GitHub Actions (`publish.yml` on `v*` tags / `workflow_dispatch`) and nowhere else. A local
  publish produces an unattested tarball and is treated as a security incident.
- The npm token (`NPM_TOKEN`) is an **automation token** authorized for the unscoped
  `latticejs` and `latticejs-*` package names per [ADR-0008](../adr/0008-unscoped-package-names.md),
  stored in GitHub Repository Actions secrets.
- `id-token: write` produces the Sigstore attestation linking each tarball to this repo, this
  workflow, and this commit.
- Every package sets `"publishConfig": { "access": "public", "provenance": true }`.
- `files` in each `package.json` is an allowlist — `dist`, `README.md`, `LICENSE`. Never `src`,
  never `tests`. A publish-time check fails if the tarball contains anything under `internal/`.
- Documentation deployments live in `.github/workflows/deploy-docs.yml` (push to `main` touching
  `docs/**` / `docs-site/**` or manual `workflow_dispatch`), deploying `docs-site/out/` to
  Cloudflare Workers (`https://latticejs.avijits.in`).

---

## 9. CHANGELOG format

One `CHANGELOG.md` per package, generated by `@changesets/changelog-github`, never hand-edited
after generation. Corrections happen in the Version Packages PR **before** the release merges.

```md
# latticejs-core

## 1.5.0

### Minor Changes

- [#412](https://github.com/latticejs/lattice/pull/412) [`a1b2c3d`](https://github.com/latticejs/lattice/commit/a1b2c3d) Thanks [@avijitsen](https://github.com/avijitsen)! - Added `token<T>(name, { scope })` so a token can declare its default scope. Providers registered for that token inherit the scope unless they override it, and `lattice doctor` flags overrides that widen it.

### Patch Changes

- [#418](https://github.com/latticejs/lattice/pull/418) [`e4f5a6b`](https://github.com/latticejs/lattice/commit/e4f5a6b) Thanks [@contributor](https://github.com/contributor)! - Fixed `LATTICE_CIRCULAR_DEPENDENCY` reporting only the last two nodes of a cycle that crossed three modules. The full path and both module boundaries are now printed.

- Updated dependencies [[`a1b2c3d`](https://github.com/latticejs/lattice/commit/a1b2c3d)]:
  - latticejs-data@1.5.0
```

Conventions:

- Sections in fixed order: `Major Changes`, `Minor Changes`, `Patch Changes`, then the automatic
  `Updated dependencies` block.
- Newest version first. Never rewrite a released section — an error in a shipped changelog is
  corrected by a note in the next release.
- The repository root has **no** aggregate `CHANGELOG.md`. The GitHub release body is the aggregate
  view, and the docs site renders a combined changelog from the per-package files.
- A `major` section always contains a fenced migration snippet.

---

## 10. Rollback

A bad version is one that is broken for a substantial set of users on install or on boot: a
corrupted tarball, a missing export, an accidental breaking change in a patch, a leaked secret.
Assume the clock starts when the report arrives.

### 10.1 Decision, within 15 minutes

| Situation | Action |
| --- | --- |
| Leaked credential, or a published tarball containing secrets | **Deprecate + rotate immediately** (§10.3), then fix forward |
| Broken install / missing export / boot failure for most users | **Untag first** (§10.2), then fix forward |
| Accidental breaking change in a patch or minor | Untag, then ship a `patch` that restores the old behaviour and re-deprecate properly |
| Bug affecting a subset with a workaround | **No rollback.** Document the workaround, fix forward on the normal cadence |

Never `npm unpublish`. Beyond 72 hours npm forbids it, and inside 72 hours it breaks every lockfile
that already resolved the version — including CI systems that will now fail to install *anything*.
Unpublishing is a bigger outage than the bug.

### 10.2 Untag — move `latest` back

```bash
# 1. Point latest at the last known-good version, for all seven packages.
for p in core http data events devtools cli; do
  npm dist-tag add "latticejs-$p@1.4.2" latest
done
npm dist-tag add "latticejs@1.4.2" latest

# 2. Verify.
for p in core http data events devtools cli; do npm view "latticejs-$p" dist-tags; done
```

`scripts/untag.ts` does this in one command — `pnpm untag 1.4.2` — because doing it by hand at
02:00 is how you retag six packages and forget the meta-package.

The bad version remains installable by exact pin, so anyone who already resolved it keeps a working
lockfile. New installs of `^1.4.0` resolve to `1.4.2`.

### 10.3 Deprecate the bad version

```bash
npm deprecate "latticejs-core@1.4.3" \
  "Broken: the /testing subpath is missing from the exports map. Use 1.4.4 or later."
```

Every install of that exact version now prints the reason. Do this for all seven packages. The
message names the symptom and the fix version — never just "do not use".

### 10.4 Fix forward

1. **Revert the offending commit on `main`** — revert first, debug after. A revert PR needs one
   approval and skips the queue.
2. Add the regression test that would have caught it. This is
   [CANON §16](../CANON.md#16-quality-bars-non-negotiable) and it is not waived for incidents.
3. Ship `1.4.4` through the ordinary Changesets flow. Do not hand-publish, do not skip CI, do not
   skip the checklist. Every hand-published emergency fix in the history of package management has
   produced a second incident.
4. `npm dist-tag add latticejs-core@1.4.4 latest` happens automatically on publish; confirm it.

### 10.5 Postmortem

Within **5 working days**, a blameless postmortem in `docs/incidents/<date>-<slug>.md`: timeline,
user impact, root cause, why the release checklist did not catch it, and the checklist or CI change
that will. **Every rollback adds exactly one item** to §4 or to CI. A postmortem that ends in "be
more careful" is not accepted.

---

## 11. Quick reference

```bash
pnpm changeset                  # add a changeset (do this in the feature PR)
pnpm changeset --empty          # declare "no user-visible change"
pnpm changeset status --verbose # what would the next release be?
pnpm changeset pre enter next   # start a pre-release line
pnpm changeset pre exit         # end it
pnpm untag <good-version>       # move `latest` back across all seven packages
```

| I want to… | Read |
| --- | --- |
| Know what to put in a commit message | [CONTRIBUTING §5](./CONTRIBUTING.md) |
| Know what tests my change owes | [TESTING §11](./TESTING.md#11-what-each-kind-of-contribution-must-test) |
| Change something CANON decides | [ADR process](../adr/README.md) |
| See what ships in which phase | [Roadmap](../plan/02-roadmap.md) |
| Understand the workspace and CI wiring | [Repo structure](../plan/07-repo-structure.md) |
