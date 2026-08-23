---
"@latticejs/core": minor
"@latticejs/events": minor
"@latticejs/cli": patch
---

Durable, compensating workflows. `defineWorkflow()` declares ordered steps with optional
per-step retry and `compensate` hooks; `WorkflowEngine` persists every transition through
the same `Repository` contract the outbox uses, unwinds completed steps in reverse on
failure (saga), and `resume()` picks interrupted runs back up after a crash — including
mid-compensation. `WorkflowsModule.forRoot()` provides the engine, subscribes event
triggers (run ids derived from event ids, so redelivery cannot double-start), and sweeps
for interrupted runs at startup.

The Application Graph gains first-class `WorkflowNode`s (`workflow:<name>`, steps,
trigger) and a `triggers` edge kind; plugins contribute them via the new `addWorkflows`
setup hook. `lattice graph` metadata counts and lists workflows.
