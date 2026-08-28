# Glossary

Every term LatticeJS uses, defined against the implementation rather than against
intuition. Where a term is overloaded elsewhere in the ecosystem, the entry says what it
does **not** mean here.

Terms are grouped by the layer they belong to. Within a group they read in dependency
order — later entries assume earlier ones.

---

## The graph

### Application Graph

The complete, JSON-serializable description of an application: every module, provider,
route, event, workflow and queue as a node, plus the edges between them. It is the
framework's intermediate representation (IR), produced by lowering the module tree during
bootstrap and **frozen** before the first provider is constructed.

Everything downstream reads this one structure — the container wires from it, the router
compiles from it, OpenAPI is assembled from it, `lattice graph` renders it, and
`@latticejs/devtools` audits it. The rule that keeps this honest: *if a feature cannot be
represented as nodes and edges, it is not a framework feature yet.*

```ts
const { graph, issues } = await Application.inspect(AppModule)
// graph.providers, graph.routes, graph.events, graph.workflows, graph.queues …
```

`inspect()` builds the graph with **zero side effects**: no provider is constructed, no
port is bound, no connection is opened. That is what lets the CLI analyze a production
application safely.

### Node

One addressable thing in the graph. Six kinds exist, each with a stable id:

| Kind | Id format | Example |
| --- | --- | --- |
| Module | `module:<name>` | `module:billing` |
| Provider | `provider:<module>/<name>` | `provider:billing/InvoiceService` |
| Route | `route:<METHOD> <path>` | `route:GET /users/:id` |
| Event | `event:<Name>` | `event:UserCreated` |
| Workflow | `workflow:<name>` | `workflow:provision-tenant` |
| Queue | `queue:<name>` | `queue:send-email` |

### Stable id

The identity of a node, derived from names rather than from position or insertion order.
Stability is a hard requirement: graph diffing, provider overrides in tests, tenant
variant maps and devtools findings all key off these strings, so a node that keeps its
meaning must keep its id across builds.

### Edge

A typed relationship between two nodes. Six kinds: `provides`, `imports`, `handles`,
`emits`, `consumes`, `triggers`. Edges are what make questions like "what breaks if I
change this?" answerable without reading code — see `dependentsOf()` in devtools.

### Lowering

The bootstrap step that turns the authored module tree (classes, decorators, `defineX()`
results) into graph nodes and edges. After lowering, no class reference or function
remains in the graph — only strings, numbers, booleans and plain objects.

### Frozen

The graph is `Object.freeze`d once every plugin has contributed. Nothing mutates the shape
of an application after bootstrap, which is what makes the serialized graph a truthful
description of the running process rather than a snapshot that drifts.

---

## Dependency injection

### Provider

Anything the container can construct and hand out: a class, a factory, a value, or an
existing binding aliased under a new token. Every provider becomes a `ProviderNode`
carrying its scope, visibility, dependencies and (when tenanted) its variant map.

### Token

The key a dependency is requested by. A token is a branded symbol carrying a phantom type
parameter, so `container.resolve(DATABASE_URL)` returns `string` rather than `unknown`
without a cast:

```ts
export const DATABASE_URL = token<string>("DATABASE_URL")
```

Classes are usable as tokens directly. String tokens are deliberately **not** supported —
they collide silently across modules.

### Scope

The lifetime and sharing rule for a provider's instances. Five exist:

| Scope | One instance per | Typical use |
| --- | --- | --- |
| `singleton` | Application | Stateless services, clients, pools |
| `module` | Importing module | Per-feature caches or counters |
| `tenant` | Tenant | Per-customer configuration, connections |
| `request` | Request or message | Request context, per-call auditing |
| `transient` | Resolution | Cheap, stateful helpers |

### Scope widening

A wider-lived provider depending on a shorter-lived one — a singleton that injects a
request-scoped service, for example. The instance it captured on first resolution would
then leak across every later request. LatticeJS treats this as a **bootstrap error**, not
a runtime surprise, and names the offending pair in the message.

### Module visibility

A provider is private to its module unless the module `exports` it. The container enforces
this at resolution time, so an import you never declared cannot be reached by accident.
`internal: true` marks framework infrastructure (`module:http`, `module:events`) so it can
be hidden from user-facing output.

### Variant / variant map

A per-tenant implementation of a token. Each variant is a real node in the graph with a
`variantOf` field, and the dispatching node carries `variants: { byTenant, fallback }` —
so which code runs for which customer is visible in `lattice graph` rather than decided by
hidden runtime branching.

---

## Authoring

### Dual authoring API

Every capability is expressible two ways: with decorators (`@Module`, `@Injectable`,
`@Controller`, `@Get`, `@OnEvent`) or with functions (`defineModule`, `defineService`,
`routes()`, `defineHandler`). Both produce **structurally identical** graph nodes.

They are not byte-identical: a class provider lowers with `kind: "class"` and a factory
with `kind: "factory"`, because that difference is real. Everything else — ids, scope,
visibility, dependency lists, contracts — matches, and a parity test ships with each
feature.

### Standard decorators

TC39 stage-3 decorators, the ones TypeScript 5 emits without `experimentalDecorators`.
LatticeJS uses **only** these, with no `reflect-metadata` and no `emitDecoratorMetadata`.

The practical consequence: **parameter decorators do not exist** in the proposal, so
`@Inject(TOKEN)` on a constructor argument is impossible. Dependencies are declared at one
of three sites instead:

```ts
@Injectable({ deps: [Database, Cache] })          // on the decorator
class UserService { static deps = [Database] }    // as a static field
defineService({ name: "…", inject: [Database] })  // in the definition
```

### Contract

A declaration of a route's inputs and outputs in terms of DTOs — `params`, `query`, `body`,
`response`. The contract is enforced at runtime (a bad body produces a 422 listing every
issue), used to strip undeclared fields from responses, and assembled into the OpenAPI
document. A route without contracts still works; it simply validates nothing and does not
appear in the generated API description.

### DTO

A schema declared with `dto()`. One declaration yields the runtime validator, the inferred
static type (`Infer<typeof X>`), a JSON Schema 2020-12 document, an OpenAPI 3.1 fragment,
and a serializer. LatticeJS ships its own schema core rather than depending on one, and
bridges to any Standard Schema implementation (zod, valibot, arktype) through
`fromStandardSchema()`.

---

## Runtime

### Bootstrap

The sequence `Application.create()` performs: collect module definitions → lower to a
graph → validate → run plugin `setup` → freeze the graph → run plugin `finalize` → apply
overrides → construct singletons → run plugin `start` → register transports. Binding ports
is deliberately *not* part of it; that happens in `listen()`.

```mermaid
flowchart TD
    A[collect module definitions] --> B[lower to graph]
    B --> C[validate]
    C --> D[plugin setup]
    D --> E[freeze graph]
    E --> F[plugin finalize]
    F --> G[apply overrides]
    G --> H[construct singletons]
    H --> I[plugin start]
    I --> J[register transports]
```

> **Note:** Binding ports is deliberately not part of bootstrap. `Application.create()`
> stops short of it so that `inspect()` can build the same graph without opening a socket.

### Plugin

An extension that participates in bootstrap. A plugin may contribute nodes and edges
(`setup`), react to the final frozen graph (`finalize`), register transports and lifecycle
listeners (`start`), and clean up (`stop`). A plugin holding per-application state must be
declared as a `PluginFactory` — a function returning a fresh plugin — or the second
application to boot the same module inherits the first one's state.

### Transport

Something that accepts external work and drives it through the application: the HTTP
transport, and anything else registered via `addTransport`. `Application.listen()` starts
every registered transport; `close()` drains them in reverse.

### Adapter

The server implementation underneath a transport. `NodeHttpAdapter` is the default;
`@latticejs/adapter-fastify` swaps in Fastify without the pipeline above it noticing.
Adapters live in `adapters/` rather than in the six packages, which is what allows them to
carry dependencies (`pg`, `fastify`) that `@latticejs/core` never could.

### Context

The ambient per-unit-of-work state: correlation ids, logger, DI scope, abort signal,
tenant, and a free-form `state` map. Available in HTTP requests, event handlers, workflow
steps and queue jobs alike — which is what lets one service be called from any of them
without changing shape.

Expensive members are lazy. The child logger, the `state` map, the request scope and the
`AbortController` are each built on first access, because most requests touch none of them.

### Correlation

The triple `{ requestId, traceId, spanId }` attached to every unit of work, propagated into
logs, echoed on the response, captured by events at construction time, and stored on outbox
rows and jobs so a background effect can be traced back to the request that caused it.

### Lifecycle hook

A method the framework calls at a known moment: `onModuleInit`, `onApplicationBootstrap`,
`onHealthCheck`, `beforeApplicationShutdown`, `onApplicationShutdown`, and others. Thirteen
exist. Hooks run in dependency order on the way up and in reverse on the way down.

---

## Messaging

### Event

An immutable, validated fact. `event("UserCreated", { … })` returns a callable definition;
calling it validates the payload **at construction**, so a malformed event fails at the
producer rather than inside a consumer at 3am. Every instance carries an `id`, an
`occurredAt`, and the ambient correlation.

### At-least-once

The delivery guarantee LatticeJS offers everywhere it delivers anything: the bus, the
outbox, workflow steps and job queues. A crash between doing work and recording that the
work was done causes a redelivery. Exactly-once delivery is not on offer from anyone;
exactly-once *effects* are built from at-least-once delivery plus idempotent handlers, and
every surface hands you the key to be idempotent with (`event.id`, `runId`, `jobId`).

### Dead letter (DLQ)

Where a message goes after exhausting its retries. Failed jobs stay in the store with
`status: "failed"` and their last error; failed event deliveries land in the bus's dead
letter list. Both are inspectable and re-armable rather than silently dropped.

### Outbox

A table of events written **inside** the caller's database transaction, so a rollback takes
the event with it and a commit makes it durable before anything is delivered. A relay then
reads undelivered rows and emits them. This is the standard answer to the dual-write
problem: never write to the database and the broker in two separate steps.

### Workflow / saga

An ordered series of steps with compensations. When a step fails past its retries, the
completed steps' `compensate` hooks run in reverse — the saga pattern, which is how you get
rollback-like behaviour across systems that have no shared transaction. Every transition is
persisted before it is acted on, so `resume()` can pick up a crashed run mid-flight,
including mid-compensation.

### Queue / worker

A queue is a named channel of persisted jobs with an optional payload contract; a worker is
the handler that drains one, with its own concurrency and retry policy. Jobs support delay,
idempotency keys, retry with backoff, dead-lettering and crash recovery.

### Event bridge

An adapter that fans events out across application instances (`adapter-redis`,
`adapter-nats`). Each bridge stamps its own origin on published messages so an instance
never re-processes its own emissions, and remote messages are delivered through the local
bus so ordinary retry and dead-lettering still apply.

---

## HTTP

### Radix tree router

The routing structure: a prefix-compressed tree where each node holds the longest shared
path segment. Matching is proportional to the length of the path rather than to the number
of routes. Static segments beat parameters, which beat wildcards, and backtracking is
bounded.

### Stage / pipeline

A stage is one step in the request pipeline — the framework's term for middleware. Stages
compose into a pipeline that is built **once at bootstrap**, not per request. `Next` may
return synchronously, which preserves a fast path for stages that do no async work.

### Batteries-included middleware

The eleven stages shipped in `@latticejs/http`: request id, request logger, security
headers, CORS, body parser, cookies, compression, ETag, rate limit, timeout, and static
files. They are configured through `HttpModule.forRoot()` rather than assembled by hand,
and each can be switched off with `false`.

### Health probe

`/health`, `/health/live` and `/health/ready`, aggregating every provider's
`onHealthCheck()` with a per-check timeout. Readiness flips false during
`beforeApplicationShutdown`, so a load balancer stops sending traffic before the process
starts refusing it.

### Graceful shutdown

Stop accepting connections, wait for in-flight requests up to a bounded grace period, then
destroy what remains. Bounded on purpose: a deploy that hangs forever on one stuck handler
is worse than a few dropped responses.

---

## Multi-tenancy

### Tenant

A customer boundary. Tenants are resolved per request by a **resolver** (header, subdomain,
path prefix, JWT claim, query parameter, cookie, custom, or a composite), looked up in a
**registry**, and then made ambient on the context.

### Tenant scope manager

The component that leases a per-tenant DI scope for the duration of a request and releases
it afterwards, so tenant-scoped providers are shared within a tenant and never across
tenants.

### Per-tenant business logic

Different implementations of the same token for different customers, declared as variants.
The graph records exactly which provider serves which tenant — the alternative, an `if
(tenant === "acme")` inside a service, is invisible to every tool.

---

## Tooling

### Doctor

Advisory architecture review over the graph (`runDoctor` in devtools, `lattice doctor` in
the CLI). Doctor findings are *quality* signals — a god module, an orphan event, an
uncontracted route. Wiring *errors* are not doctor's job; those fail the bootstrap.

### Graph diff

A structural comparison of two graphs by stable node id, answering the review question a
file diff cannot: what did this change do to the shape of the application? New routes,
dropped providers and widened exports all surface even when the code diff looks innocuous.

### `app.config.metadata.json`

A generated JSONC file describing the application: counts, modules, providers, routes,
events, workflows, queues and diagnostics. It carries an `// AUTO generated dont edit`
banner and is reproducible — the same graph produces byte-identical output.

### Testing kit

`createTestApp()` and `createTestServer()`: boot a real application with provider overrides
applied by token, exercise it over a real port, and close it automatically. Overrides
replace **every** binding of a token, not just the first one found.
