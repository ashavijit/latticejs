---
"@latticejs/core": minor
"@latticejs/http": patch
---

Close the A5 HTTP overhead budget: payload overhead is now ~14% over raw `node:http`
(budget 15%; 61.6% at first measurement), with absolute throughput up 18%.

`@latticejs/core` adds `Context.hasState` — whether the lazy `state` map has been touched —
and lets `CreateContextOptions.signal` be a thunk built on first read; trace/span ids are
now minted lazily too.

`@latticejs/http` batches response headers into a single `writeHead`, passes string bodies
through to `end(string)` for a merged header+body write, defers the per-request
`AbortController`, client-disconnect link, and query/ip/protocol parsing until first read,
skips ETag/compression policy lookups when no stage touched `ctx.state`, and drops the
dispatch chain's extra async frames and final flush wait.
