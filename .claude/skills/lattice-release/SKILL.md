---
name: lattice-release
description: Use when shipping or publishing a LatticeJS change — "add a changeset", "what bump is this", "patch or minor or major", "cut a release", "publish to npm", "version packages", "changeset status failing", "release checklist", "verify the published package", "the release is broken, roll it back", "deprecate a version", "pre-release / next tag". Covers changeset authoring with good and bad examples, semver decisions including type-level breaks, the pre-release checklist, the command sequence, artifact verification and rollback.
---

# Ship a LatticeJS release

Versioning policy is [`docs/CANON.md`](../../../docs/CANON.md) §15–16; the mechanics are
[`docs/plan/07-repo-structure.md`](../../../docs/plan/07-repo-structure.md) §8. The six packages plus
the `latticejs` meta-package are a **`fixed` group**: they all publish on every release with the same
version number. Adapters version independently.

## Step 1 — Write the changeset (every PR that moves public API)

```bash
pnpm changeset          # pick packages, pick the bump, write the summary
```

It writes `.changeset/<random-name>.md`. Commit it **with the code and the doc update** — CANON §16
rule 1, and CI fails the PR if `packages/*/src/**` changed in a file reachable from `index.ts` and no
changeset was added.

The summary is user-facing changelog copy. Someone upgrading reads it to decide whether they care.

```md
---
"@latticejs/core": minor
---

Scope-widening errors now name the offending constructor parameter and its position, and the fix
line suggests the narrower scope. `LATTICE_SCOPE_WIDENING` is unchanged.
```

```md
---
"@latticejs/core": patch
---

Refactor container internals and clean up some types.
```

The second is unacceptable: it tells a user nothing, and "some types" hides whether their build
breaks. Rules for the summary:

- Lead with the effect on the user, not the implementation ("Routes with duplicate normalized paths
  now fail at bootstrap" — not "added rule-route-conflicts.ts").
- Name the symbols, error codes and CLI flags involved, exactly as they are spelled.
- One changeset per user-visible change, even if one PR ships three. Three changesets produce three
  changelog lines; one changeset produces one paragraph nobody can scan.
- Breaking? Add a `**Migration:**` line with the before/after code. No exceptions.
- List **only** the packages whose source actually changed. Listing one member of the `fixed` group
  versions all seven anyway; listing an adapter that did not change publishes a pointless version.

## Step 2 — Choose the bump

Pre-1.0 (we are on `0.x`), changesets treat `minor` as the breaking bump. Use this table:

| Change | Bump before 1.0 | Bump after 1.0 |
| --- | --- | --- |
| Bug fix, internal refactor, docs, perf with identical signatures | `patch` | `patch` |
| New export, new optional option, new CLI command or flag | `minor` | `minor` |
| New required option, removed/renamed export, changed default | `minor` | `major` |
| Any change to an `AppError`/`LatticeError` **code** | not allowed — codes never change once shipped (CANON §18) | same |
| Any change to a `*Node`/`*Edge` field, id format, or `graph.json` key order | `minor` | `major` |
| Wire-format error body shape change | `minor` | `major` |
| Node engine floor raised above 20.11 | `minor` | `major` |
| Adapter conformance suite gains an assertion existing adapters fail | `minor` on the owning package | `major` |

**Type-level breaking changes are breaking changes.** These count even though the JavaScript is
byte-identical, because a consumer's `tsc` goes red:

- narrowing a parameter type or widening a return type;
- making an optional property required, or adding a required member to an interface a user
  implements (`HttpAdapter`, `DatabaseAdapter`, `Guard`);
- turning a `string` into a union, or a union into a narrower union;
- adding a generic parameter without a default;
- changing `unknown` to a concrete type in a public signature;
- re-exporting a type under a new name and removing the old alias.

Adding an **optional** property to an interface the framework produces (not one users implement) is
`minor`. If you cannot decide, write the two-line consumer snippet that would break and put it in
the changeset — if you cannot write one, it is not breaking.

A `major` on any member of the `fixed` group majors all seven. That is the point of `fixed`; do not
fight it by converting the group to `linked` later.

## Step 3 — Pre-release checklist (run before merging the Version Packages PR)

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm boundary && pnpm exports
pnpm bench && node --experimental-strip-types scripts/bench-compare.ts
pnpm changeset status --verbose      # every pending change is accounted for
```

- [ ] All six CI jobs green on the release commit (`lint`, `typecheck`, `test`, `build`, `boundary`, `bench`).
- [ ] Test matrix passed on Node **20.11** as well as 22 and 24 — a failure on the floor is a real failure.
- [ ] Coverage at the bar: 90% lines `core`/`data`, 80% elsewhere.
- [ ] `packages/core/package.json` `dependencies` is still `{}`.
- [ ] Cold start < 100 ms p95 and HTTP overhead < 15% on `examples/rest-api`.
- [ ] Every changeset summary is user-facing prose; breaking ones carry a `**Migration:**` line.
- [ ] Any ADR that this release makes real is `Accepted` and CANON is updated (see
      [`lattice-write-adr`](../lattice-write-adr/SKILL.md)).
- [ ] `docs/packages/*.md` matches the shipped API; graph golden files updated if graph output moved.
- [ ] `examples/*` build and boot against the new versions.

## Step 4 — Release command sequence

Normal path, driven by `.github/workflows/release.yml`:

```text
1  merge feature PRs to main         (each carries its own .changeset/*.md)
2  changesets/action opens "Version Packages"
       → bumps all 7 fixed packages to the same next version
       → rewrites every CHANGELOG.md from the summaries
       → deletes the consumed .changeset/*.md
       → rewrites workspace:* to the concrete version via publishConfig
3  review that PR as a real PR: version numbers, changelog prose, no stray changeset left behind
4  merge it → the workflow runs:  turbo run build && changeset publish   (npm publish --provenance)
5  git tags v<version> plus per-package tags are pushed; the GitHub release is created
```

Manual publish from a clean checkout, only when the workflow is unavailable:

```bash
git checkout main && git pull && pnpm install --frozen-lockfile
pnpm changeset version
pnpm install --lockfile-only          # refresh the lockfile after the bumps
git commit -am "chore: version packages" && git push
pnpm release                          # turbo run build && changeset publish
git push --follow-tags
```

Pre-releases:

```bash
pnpm changeset pre enter next    # versions become 1.4.0-next.0 on the `next` dist-tag
pnpm changeset version && pnpm release
pnpm changeset pre exit          # before the stable release
```

Adapters follow the same flow with their own changesets and their own version numbers. Never bump an
adapter by hand to "match" core.

## Step 5 — Verify the published artifact

Publishing is not done until an outside-in install works. Run this for at least `core`, `http` and
any package whose `exports` map changed:

```bash
npm view @latticejs/core@<version> version dist.tarball
npm audit signatures                                     # provenance attestation present

mkdir -p /tmp/lattice-verify && cd /tmp/lattice-verify && npm init -y
npm i @latticejs/core@<version> @latticejs/http@<version>
node -e "import('@latticejs/core').then(m => console.log(Object.keys(m).length))"   # ESM
node -e "console.log(Object.keys(require('@latticejs/core')).length)"               # CJS
npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext probe.ts    # types resolve
```

- [ ] All seven fixed packages published at the **same** version (`npm view` each).
- [ ] Tarball contains `dist/` and nothing from `src/`, `test/` or `src/internal/`
      (`npm pack --dry-run` lists the files).
- [ ] Both `import` and `require` work; every subpath in the `exports` map resolves.
- [ ] `.d.ts` files are present and type-check under `moduleResolution: nodenext`.
- [ ] `npx lattice@<version> --version` runs from a cold `npx` cache.
- [ ] `lattice new my-api && cd my-api && pnpm install && pnpm dev` works against the published
      versions, not the workspace ones.

## Step 6 — Rollback

npm packages are immutable and unpublishing breaks consumers' lockfiles. The order of preference:

1. **Move the `latest` tag back** — the fastest mitigation, no version is destroyed:

   ```bash
   for p in core http data events devtools cli; do
     npm dist-tag add @latticejs/$p@<last-good> latest
   done
   npm dist-tag add latticejs@<last-good> latest
   ```

2. **Deprecate the bad version** so anyone pinning it sees why:

   ```bash
   npm deprecate @latticejs/core@<bad> "Broken exports map; use <last-good> or <fixed>."
   ```

3. **Forward-fix.** Revert the offending commit on `main`, add a `patch` changeset that says what
   broke and what the fix is, and release. The reverted version number is never reused.

4. **Unpublish only** within 72 hours, only if download counts are effectively zero, and only for all
   seven at once — a partially unpublished `fixed` group leaves users with an unsatisfiable install.
   Prefer options 1–3 in every other case.

After any rollback: open an issue with the failing reproduction, add the regression test that would
have caught it (see [`lattice-test-suite`](../lattice-test-suite/SKILL.md)), and add a CI assertion
if the failure class was invisible to the existing six jobs.

## Checklist

- [ ] Changeset present, user-facing summary, correct package list, `**Migration:**` if breaking.
- [ ] Bump chosen from the Step 2 table; type-level breaks treated as breaks.
- [ ] Step 3 checklist fully green, including the Node 20.11 matrix leg and the perf gates.
- [ ] Version Packages PR reviewed as a PR: numbers, changelogs, no leftover changesets.
- [ ] All seven fixed packages at one version; adapters versioned independently.
- [ ] Step 5 verification run from a scratch directory outside the workspace.
- [ ] Tags pushed and the GitHub release created.
- [ ] If anything went wrong: `latest` moved back, bad version deprecated, forward fix released,
      regression test added.
