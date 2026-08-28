---
title: Building a financial application
description: Ledgers, idempotency, sagas, reconciliation and audit — how to build a system where losing an effect is unacceptable and every number must balance.
date: 2026-08-28
series: From zero to production
part: 4
tags: fintech, ledger, consistency, sagas
---

# Building a financial application

Streaming tolerates eventual consistency nearly everywhere; a stale recommendation row is
invisible. Money is different. A lost effect is a customer without their funds, a duplicate
effect is a customer charged twice, and both are incidents with regulators attached.

This is how to build a payments and ledger backend where the numbers always balance.

## 1. The properties that are non-negotiable

- **Durability** — an acknowledged instruction is never lost.
- **Idempotency** — a retried instruction has the effect of one instruction.
- **Auditability** — every balance is explainable from an immutable history.
- **Consistency** — the books balance at every instant, not eventually.
- **Traceability** — every movement links to its cause and its actor.

Every design decision below follows from those five.

## 2. Never store a balance as a mutable number

The most consequential decision in the system. A `balance` column that you `UPDATE` is
wrong, because it discards how it got there. When a customer disputes a figure — and they
will — you have a number and no explanation.

Store **movements**. Derive balances.

## 3. Double-entry, in earnest

Every transaction is two or more entries that sum to zero:

```text
Transfer of 50.00 from Alice to Bob

  account:alice     -50.00
  account:bob       +50.00
                    ------
  sum                 0.00
```

The invariant is that the sum of every entry in the ledger is always zero. It is trivially
checkable, and it catches an entire category of bug — a partially applied transfer becomes
detectable rather than silent.

## 4. The ledger schema

```ts
const LedgerEntry = dto({
  id: uuid(),
  transactionId: uuid(),
  accountId: uuid(),
  /** Signed minor units. Negative debits, positive credits. */
  amount: integer(),
  currency: string().length(3),
  /** Ordering within the account, assigned on write. */
  sequence: integer(),
  occurredAt: iso(),
  metadata: record(string()).optional(),
}, { name: "LedgerEntry" })
```

Entries are **append-only**. There is no update path and no delete path — not by
convention, but because the table grants no such permission to the application role.

## 5. Never use floating point for money

`0.1 + 0.2 !== 0.3`. That is not a curiosity in a financial system; it is a class of defect
that appears as a one-cent discrepancy in a reconciliation report six months later.

Store **integer minor units**: 50.00 EUR is `5000`. Currency determines the exponent (JPY
has none, KWD has three), so the exponent must come from currency data rather than a
hard-coded `100`.

## 6. Corrections are new entries

To fix a mistake you post a reversal, never an edit:

```text
tx_9f2  transfer      alice -50.00   bob +50.00
tx_a13  reversal      alice +50.00   bob -50.00   (reverses tx_9f2)
```

The mistake stays visible. That is a feature: an auditor asking "was this ever wrong?"
deserves an answer, and an edited history cannot give one.

## 7. Balances are derived, then cached

```sql
SELECT SUM(amount) FROM ledger_entries WHERE account_id = $1
```

Correct, and too slow once an account has a million entries. The standard answer is
**snapshots**: periodically materialize a balance at a known sequence, then sum only the
entries after it.

```ts
const balance = snapshot.amount + (await entries.sumAfter(accountId, snapshot.sequence))
```

The snapshot is a cache of a derivable value, so a corrupt snapshot is recoverable by
recomputation — unlike a mutable balance column.

## 8. Idempotency starts at the edge

```ts
@Post("/transfers")
@Contract({ body: CreateTransfer, response: Transfer })
async create(ctx: ContractContext<{ body: typeof CreateTransfer }>) {
  const key = ctx.request.header("idempotency-key")
  if (key === undefined) throw new BadRequest("Idempotency-Key header is required.")

  const existing = await this.idempotency.find(key)
  if (existing !== undefined) return existing.response

  // …
}
```

The header is **required**, not optional. Every client retries eventually — a mobile app on
a subway, a partner's batch job, your own retry policy — and without a key a retry is a
second transfer.

## 9. Idempotency records must be transactional

```ts
await db.transaction(async (tx) => {
  await idempotency.claim(key, { requestHash }, tx)   // unique constraint on key
  const transfer = await transfers.create(input, tx)
  await ledger.post(entriesFor(transfer), tx)
  await idempotency.complete(key, { response: transfer }, tx)
})
```

Claim and effect commit together. If they do not, a crash between them leaves a key marked
used with no effect — and the retry returns success for something that never happened.

## 10. Hash the request, not just the key

Store a hash of the request body with the key. If the same key arrives with a *different*
body, that is a client bug and must be a 422 — not a silent replay of the earlier response,
which would tell the client their new instruction succeeded when it was never executed.

## 11. Transfers are a state machine

```text
pending -> authorized -> captured -> settled
   |            |            |
   +-> rejected +-> voided   +-> refunded
```

Model states explicitly, allow only declared transitions, and record every transition with
its cause and timestamp. A boolean `completed` flag cannot express "authorized but not
captured", which is where most payment money actually sits.

## 12. Authorization and capture are different events

Cards authorize (reserve funds) then capture (take them). They can be hours apart, and an
authorization can expire.

Conflating them means you cannot represent a reserved-but-not-taken amount — which is
exactly what a customer sees as a pending charge, and exactly what they call about.

## 13. External calls belong outside the transaction

```ts
// Wrong: an external call inside a database transaction.
await db.transaction(async (tx) => {
  await ledger.post(entries, tx)
  await psp.charge(card, amount)   // holds the transaction open for a network round trip
})
```

The database transaction now lasts as long as a third party's latency, holding locks and a
pool connection. Under load that alone will take the service down.

## 14. The correct shape: persist, then act

```ts
const transfer = await db.transaction(async (tx) => {
  const record = await transfers.create({ ...input, status: "pending" }, tx)
  await outbox.publish(TransferRequested({ transferId: record.id }), { transaction: tx })
  return record
})
```

The instruction is durable before anything external is attempted. A worker consumes the
event and calls the provider, so a crash loses nothing — the event is still there.

## 15. The outbox is mandatory here

Writing to the database and publishing to a broker are two systems. Sequential writes leave
a window where one succeeded and the other did not.

In a streaming service that costs you a stale row. In a financial service it costs you a
payment that was recorded but never executed, or executed but never recorded. The outbox
closes that window by making the event part of the same transaction.

## 16. Attempts are incremented before the effect

The relay increments `attempts` **before** emitting, not after. That ordering is the
difference between at-least-once and at-most-once: a crash mid-emit leaves the row eligible
for retry (possible duplicate, recoverable by idempotency) rather than looking untouched
(possible loss, not recoverable at all).

Duplicates are survivable. Losses are not.

## 17. Sagas for multi-step money movement

A payout touches several systems: reserve funds, call the provider, record the payout,
notify the user. There is no distributed transaction across them, so use a saga with
compensations:

```ts
const Payout = defineWorkflow({
  name: "payout",
  trigger: PayoutRequested,
  steps: [
    {
      name: "reserve",
      run: ({ input, runId }) => ledger.reserve(input.accountId, input.amount, runId),
      compensate: ({ input, runId }) => ledger.release(runId),
    },
    {
      name: "execute",
      retry: { attempts: 5 },
      run: ({ input, runId }) => psp.payout({ ...input, idempotencyKey: runId }),
      compensate: ({ runId }) => psp.cancel(runId),
    },
    {
      name: "confirm",
      run: ({ input, results }) => ledger.settle(input.accountId, results.execute),
    },
  ],
})
```

## 18. `runId` is the idempotency key throughout

Every step passes `runId` to the external system as its idempotency key. If the workflow
resumes after a crash and re-runs a step, the provider deduplicates it. Without that, resume
becomes a second payout.

## 19. Compensations must be idempotent too

A crash mid-compensation replays it. `release()` must tolerate being called twice, as must
`cancel()`. The engine decrements its progress marker only after a compensation succeeds,
so it resumes with exactly the steps still owed — but the step itself must still be safe to
repeat.

## 20. When compensation fails, say so loudly

If a compensation itself throws, the run ends `failed` rather than `compensated`. That
distinction is deliberate: `compensated` means the system is consistent again, `failed`
means money is in an indeterminate state and a human is owed a look.

Alert on `failed` runs. They are rare and they are always important.

## 21. Some things cannot be compensated

You cannot un-send money. Once a provider has executed a payout, the compensation is a
*new* transfer in the other direction, subject to its own failures.

Design so irreversible steps come last, after everything reversible has succeeded. That
single ordering rule removes most impossible recovery scenarios.

## 22. Reconciliation is not optional

Every day, compare your ledger against the provider's statement. Three outcomes:

- In both, matching — fine.
- In yours, not theirs — a payment you believe happened and did not.
- In theirs, not yours — money moved that you did not record.

The third is the frightening one, and only reconciliation finds it. Systems without it do
not have fewer discrepancies; they have undiscovered ones.

## 23. Reconciliation as a scheduled workflow

```ts
const DailyReconciliation = defineWorkflow({
  name: "daily-reconciliation",
  steps: [
    { name: "fetch", run: ({ input }) => psp.statement(input.date) },
    { name: "match", run: ({ results }) => matcher.run(results.fetch) },
    { name: "report", run: ({ results }) => reports.publish(results.match) },
  ],
})
```

Discrepancies become tickets, not log lines. A discrepancy nobody is assigned to is a
discrepancy that ages into an audit finding.

## 24. Currency is not a formatting concern

Multi-currency systems need: an exponent per currency, an explicit rate with a timestamp
and a source for every conversion, and the converted **and** original amounts stored
together.

Never convert twice from the same source amount — rounding differences accumulate, and
"where did the cent go" is a question with an expensive answer.

## 25. Rounding must be a stated policy

Splitting 10.00 three ways gives 3.33, 3.33, 3.34. Someone gets the extra cent, and which
someone must be deterministic and written down.

The failure to avoid is rounding each part independently and losing a cent that then makes
the ledger fail its zero-sum check.

## 26. Every entry links to its cause

```ts
metadata: {
  cause: "workflow:payout",
  runId: "run_8f2c…",
  actor: "user:1234",
  requestId: "req_a91f…",
}
```

Given any entry you can answer: what caused this, who initiated it, which request, which
workflow run. That chain is what turns "the balance is wrong" into a ten-minute
investigation instead of a week.

## 27. Audit logs are append-only and separate

Separate from application logs, which rotate and are sampled. Audit records are retained
for years, immutable, and cover every state change with actor, timestamp and before/after
values.

Treat retention as a requirement with a number attached, because a regulator will.

## 28. Authorization is per-operation, not per-endpoint

`POST /transfers` is not one permission. Moving money from an account you own, from an
account you administer, and from a customer's account on their behalf are three different
authorizations with three different audit trails.

Check at the resource, with the actor, on every call.

## 29. Limits, velocity and the fraud surface

Per-transaction limits, daily velocity limits and unusual-pattern detection belong in the
transfer path. They will occasionally block a legitimate customer, which is why a limit
must produce a specific, actionable denial reason rather than a generic failure.

## 30. Test the invariant, continuously

```ts
test("the ledger sums to zero", async () => {
  expect(await ledger.sumAllEntries()).toBe(0)
})
```

Run it in CI against a seeded database, and run it in production as a scheduled check. It
is one query, and it catches the worst class of bug that exists in this domain.

## 31. Property-based tests for the money paths

Example tests check the cases you thought of. Financial bugs live in the ones you did not:

```ts
property("transfers preserve total balance", integer(), (amount) => {
  const before = totalBalance()
  transfer(alice, bob, amount)
  expect(totalBalance()).toBe(before)
})
```

Generate thousands of amounts including zero, one, and the maximum. The framework will find
your off-by-one before a customer does.

## 32. Chaos testing the failure paths

Deliberately kill the process between the ledger write and the provider call. Between the
provider call and the confirmation. During compensation.

The system must reach a consistent state every time. If you have not tested that, you do
not know it — you are hoping.

## 33. What good looks like operationally

- Zero unexplained discrepancies in daily reconciliation.
- Every `failed` workflow run triaged within a business day.
- Ledger zero-sum check green, continuously.
- Idempotency replay rate visible (it should be non-zero — clients do retry).
- p99 on the transfer path within budget, because slow money looks broken.

## 34. The architecture in one paragraph

An append-only double-entry ledger in integer minor units, with balances derived and
snapshotted; mandatory idempotency keys claimed in the same transaction as their effect;
instructions persisted before any external call and dispatched through a transactional
outbox; multi-step movements as sagas whose compensations are idempotent and whose
irreversible steps come last; daily reconciliation against every provider; and a zero-sum
invariant checked continuously in CI and in production.

## 35. The thread through all four parts

Part one built something that works. Part two made it survivable. Part three scaled it to a
load that arrives all at once. Part four made it correct in a domain where correctness is
the product.

The constant across all four is that the interesting decisions were never about routing or
serialization. They were about what happens when a process dies at the worst possible
moment — and the architectures that survive are the ones where that question was asked
first.
