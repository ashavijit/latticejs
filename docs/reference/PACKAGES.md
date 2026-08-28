# The package boundary

Why LatticeJS is six packages rather than one, what each one *means*, and — the part that
actually keeps a framework coherent — what each one is forbidden from doing.

A package boundary is a promise about dependencies. Break it once for convenience and the
graph of what-imports-what stops being a design and starts being an accident.

---

## The shape

```text
                    ┌──────────────┐
                    │     core     │  zero runtime dependencies
                    └──────┬───────┘
          ┌────────────┬───┴────┬─────────────┐
          ▼            ▼        ▼             ▼
      ┌───────┐   ┌────────┐ ┌──────┐   ┌──────────┐
      │ http  │   │  data  │ │ cli  │   │ devtools │
      └───┬───┘   └───┬────┘ └──────┘   └──────────┘
          │           │
          └─────┬─────┘
                ▼
           ┌─────────┐
           │ events  │
           └─────────┘

        adapters/*  →  depend on packages, never the reverse
```

Dependencies point **downward only**. Enforcement is not a review convention: each package
declares its allowed imports in `biome.json`, and CI fails the build on a violation.

---

## `@latticejs/core`

**Means:** the application itself — everything true of a Lattice program regardless of how
work arrives at it.

Modules, the container and its five scopes, the Application Graph and its validator, the
lifecycle, configuration, structured logging, tenancy, plugins, and `Application.inspect()`.

**Depends on:** nothing. Zero runtime dependencies, and this one is absolute.

The rule is not asceticism. `core` is loaded by every application, every test, every CLI
invocation and every tool that reads a graph; a transitive dependency here is a transitive
dependency for the entire ecosystem, forever. Everything `core` needs — schema-free
validation of its own config, id generation, structured logging — is small enough to own.

**Must never:** know that HTTP exists. There is no `Request` type in `core`, no status code,
no header. A transport is something that registers itself; `core` only knows it can be
started and closed.

---

## `@latticejs/http`

**Means:** HTTP as one way work arrives.

The radix-tree router, the request pipeline and its eleven built-in stages, contracts on
routes, the Node adapter, health probes, OpenAPI assembly, WebSockets, and graceful
shutdown.

**Depends on:** `core`, `data` (for contracts).

**Must never:** be required in order to build an application. A Lattice program with no HTTP
surface — a worker draining a queue, a CLI tool, a cron process — imports `core` and
`events` and nothing else. This is why the transport abstraction exists at all: if `core`
knew about HTTP, every worker would carry a router it never uses.

The interesting design constraint is that the *pipeline* must not know which server is
underneath it. That is what lets `adapter-fastify` swap the server out while contracts,
tenancy, middleware and health probes behave identically — proven by re-running the Node
adapter's test suite against Fastify.

---

## `@latticejs/data`

**Means:** the shape of data and the systems that store it.

The schema core and `dto()`, type inference, JSON Schema and OpenAPI emission, the Standard
Schema bridge, caching, the database abstraction with its transaction engine, and layered
configuration with secrets.

**Depends on:** `core`.

**Must never:** contain a driver. There is no `pg`, no `redis`, no ORM here — only the
`Database`, `Repository` and `Transaction` contracts, plus an in-memory implementation for
tests. Real drivers live in `adapters/`.

That split is what makes the transaction engine reusable: `runTransaction` implements
ordering, nesting via savepoints, `onCommit`/`onRollback` hooks and the already-settled
guard **once**, against a small `TransactionDriver` interface. Postgres implements the
driver; the semantics are not reimplemented per database, so they cannot drift.

### Why its own schema library

Depending on zod would mean the framework's public API is a fork of someone else's release
schedule, and that every consumer inherits it. `data` owns a schema core small enough to
maintain, emits standards (JSON Schema 2020-12, OpenAPI 3.1) rather than a proprietary
format, and bridges *in* from any Standard Schema implementation — so a team already using
zod keeps using zod without the framework depending on it.

---

## `@latticejs/events`

**Means:** work that happens because something happened — asynchronously, durably, and
possibly much later.

Typed events with validated payloads, the event bus with retry and dead-lettering, the
transactional outbox, durable compensating workflows, and persistent job queues.

**Depends on:** `core`, `data` (payload contracts, the `Repository` store contract).

**Must never:** assume a broker. The in-process bus is the reference implementation;
Redis and NATS fan-out live in adapters and attach to the same bus. A handler cannot tell
whether the event it is processing came from the local process or from another instance,
which is what makes single-process development honest about production behaviour.

The three durability surfaces — outbox, workflows, queues — deliberately share one storage
contract (`Repository`) rather than three bespoke ones. The memory implementation covers
tests; the Postgres adapter's repository covers production; neither engine knows which it
has.

---

## `@latticejs/cli`

**Means:** the framework's own tooling, operating on the graph.

Eleven commands — scaffolding, `dev`/`build`/`start`, `graph`, `routes`, `doctor`,
`openapi` — plus `lattice.config.ts` and the generated `app.config.metadata.json`.

**Depends on:** `core` (and reads other packages' output through the graph, not through
imports).

**Must never:** grow a dependency for output formatting. The tables, colors, argument
parser and diff renderer are hand-written, because a CLI that pulls in a dozen packages is
a CLI that takes a second to start, and `lattice graph` is run in a loop by people
debugging wiring.

Every command is a function over an `ApplicationGraph`. That is why they work identically
against a live application and against a graph serialized by another build.

---

## `@latticejs/devtools`

**Means:** analysis *of* an application rather than participation *in* one.

Advisory doctor rules with configurable thresholds, structural graph diffing, and
blast-radius queries.

**Depends on:** `core` — and only `core`.

**Must never:** inspect live objects. Devtools receives plain graph JSON and nothing else.
That constraint is what makes it work three ways with identical results: against a running
application, against a graph file produced by `lattice build`, and against a graph committed
to a pull request for review. The moment it reached for a live container, the third mode
would die.

---

## `latticejs` (meta-package)

**Means:** one install for the common case.

Re-exports `core`, `http` and `data` under a single specifier, with `cli` available as a
binary. A CI test asserts the barrel has **no name collisions** — a meta-package that
silently shadows one package's export with another's is worse than no meta-package.

---

## `adapters/*`

**Means:** the edge, where the outside world's libraries are allowed in.

| Adapter | Provides | Dependencies |
| --- | --- | --- |
| `adapter-redis` | Cache store, distributed rate limiting, event fan-out | None — hand-rolled RESP2 |
| `adapter-postgres` | `Database`, savepoint transactions, repository | `pg` |
| `adapter-fastify` | Fastify server under the untouched pipeline | `fastify` |
| `adapter-nats` | Core-NATS event bridge | None — hand-rolled text protocol |

Adapters are the reason the zero-dependency rule on `core` is sustainable rather than
dogmatic. A dependency is not forbidden; it is **contained**, at a boundary where a user
opts into it explicitly by installing the adapter.

Whether an adapter hand-rolls its protocol is decided by the protocol's size, not by
principle — see [Algorithms §10](ALGORITHMS.md). RESP2 and core NATS are small enough to
own completely. The PostgreSQL wire protocol is not, so that adapter uses `pg` and says so
in its README.

---

> **Tip:** If you are unsure whether something is a package, a plugin or an adapter, ask
> which existing package it would be *wrong* to put it in. If you cannot answer, it is not
> a package.

## Adding a seventh package

Don't — or rather, write an ADR first and expect resistance.

Six packages is a deliberate ceiling. Every additional package multiplies the version
matrix, the release surface and the number of import decisions a reader has to make.
Almost everything that feels like a new package is one of:

- a **plugin**, if it participates in bootstrap;
- an **adapter**, if it wraps an external system;
- a **module** inside an existing package, if it is just more code.

The question to answer in the ADR is not "is this useful?" but "which existing package
would be wrong to put this in, and why?"
