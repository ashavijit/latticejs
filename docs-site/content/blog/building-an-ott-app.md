---
title: Building an OTT streaming backend
description: Catalogue, entitlements, playback tokens, DRM, resume points, recommendations and live events — the architecture behind a streaming service that survives a premiere night.
date: 2026-08-27
series: From zero to production
part: 3
tags: streaming, ott, scale, events
---

# Building an OTT streaming backend

A streaming service looks simple from outside: a list of titles and a play button. The
backend is one of the more demanding systems you can build, because it combines a
read-heavy catalogue, a security-critical entitlement check, an extremely spiky write load,
and a business that notices immediately when any of it is wrong.

This is the architecture, service by service, with the decisions that matter.

## 1. What an OTT backend actually consists of

| Domain | Responsibility | Shape of load |
| --- | --- | --- |
| Catalogue | Titles, seasons, episodes, artwork, metadata | Read-heavy, cacheable |
| Search & discovery | Query, browse, recommendations | Read-heavy, personalized |
| Identity | Accounts, profiles, devices | Moderate |
| Entitlements | Who may watch what, where | Security-critical, hot path |
| Playback | Manifests, DRM licences, CDN tokens | Extremely hot, latency-sensitive |
| Telemetry | Heartbeats, resume points, QoE | Enormous write volume |
| Billing | Plans, invoices, dunning | Low volume, high consequence |

They fail differently and scale differently, which is the first argument for keeping them
as separate modules with explicit boundaries — whether or not they are separate processes.

## 2. Modules before microservices

Start as one deployable with hard module boundaries:

```ts
@Module({
  name: "app",
  imports: [
    CatalogueModule,
    IdentityModule,
    EntitlementModule,
    PlaybackModule,
    TelemetryModule,
    HttpModule.forRoot({ /* … */ }),
  ],
})
class AppModule {}
```

Because each module declares what it exports, `PlaybackModule` cannot reach into
`CatalogueModule`'s internals — the container refuses. You get the boundary discipline of
microservices without the network, and if you later split one out, the seam already exists.

## 3. The catalogue is a read model

Editors change titles rarely; viewers read them constantly. That ratio — often 10,000:1 —
means the catalogue should be shaped for reading:

- Denormalize aggressively. A title page should be one lookup, not eight joins.
- Precompute what the client needs: sorted seasons, episode counts, badge flags.
- Rebuild the read model on write, not on read.

## 4. Content is a graph, not a table

A title has seasons; seasons have episodes; episodes have renditions per language, per
region, per device class. Model it explicitly:

```ts
const Title = dto({
  id: uuid(),
  kind: enums(["movie", "series"]),
  slug: string(),
  name: string(),
  synopsis: string(),
  availability: Availability.array(),
  seasons: Season.array().optional(),
}, { name: "Title" })
```

The mistake to avoid is a single `content` table with thirty nullable columns and a `type`
discriminator. It is easy on day one and unworkable by the second content type.

## 5. Availability windows are the actual product

Rights are the hardest part of the domain and the easiest to model badly. A title is not
"available" — it is available *in a territory*, *on a plan tier*, *between two instants*,
*on certain device classes*:

```ts
const Availability = dto({
  territory: string().length(2),
  tier: enums(["free", "standard", "premium"]),
  startsAt: iso(),
  endsAt: iso().nullable(),
  devices: enums(["web", "mobile", "tv"]).array(),
}, { name: "Availability" })
```

Every query about content must respect these. A title visible one minute past its window is
a contractual breach, not a bug report.

## 6. Time is a first-class input

Because availability is time-bounded, "what is on right now" changes without anyone
deploying. Two consequences:

- Cache entries for catalogue queries must expire at the next window boundary, not on a
  fixed TTL.
- Anything precomputed (home rows, search indexes) needs scheduled recomputation as windows
  open and close.

## 7. Entitlements: the security-critical path

An entitlement check answers: *may this profile, on this device, in this country, at this
moment, play this asset?* It combines subscription state, availability, parental controls,
concurrency limits and geography.

Get it wrong permissively and you give away content. Get it wrong restrictively and you
generate support tickets during someone's evening.

```ts
@Injectable({ deps: [SubscriptionService, AvailabilityService, DeviceService] })
class EntitlementService {
  async check(request: EntitlementRequest): Promise<EntitlementDecision> {
    const subscription = await this.subscriptions.active(request.accountId)
    if (subscription === undefined) return deny("NO_SUBSCRIPTION")

    const window = await this.availability.for(request.assetId, request.territory)
    if (window === undefined) return deny("NOT_AVAILABLE_IN_TERRITORY")
    if (!window.tiers.includes(subscription.tier)) return deny("TIER_TOO_LOW")

    const streams = await this.devices.activeStreams(request.accountId)
    if (streams >= subscription.maxStreams) return deny("CONCURRENCY_LIMIT")

    return allow({ maxBitrate: subscription.maxBitrate })
  }
}
```

## 8. Denials must be specific and typed

Every denial carries a reason code, because the client renders a different screen for each:
"upgrade your plan" is a very different experience from "this is not available in your
country" or "you are watching on too many devices".

A generic 403 turns all of them into "something went wrong", which is how you lose an
upgrade conversion.

## 9. Playback tokens: short-lived, narrow, signed

The playback service does not stream bytes. It issues a short-lived, signed token that the
CDN accepts:

```ts
const token = await playbackTokens.issue({
  assetId,
  profileId,
  sessionId,
  expiresInSeconds: 30,
  constraints: { maxBitrate: decision.maxBitrate, territory },
})
```

Thirty seconds is not a typo. The token is exchanged for a manifest immediately; a long
expiry is a shareable link to your content.

## 10. Why entitlement and playback are separate

Entitlement is a business decision that can be cached briefly. Playback token issuance is a
cryptographic operation that must be fresh. Keeping them separate lets you cache the
expensive part (the decision) while never caching the part that must not be.

## 11. DRM licence acquisition

For protected content, the player asks a licence server for a key. Your backend's job is to
authorize that request — the licence server itself is usually a vendor.

The trap: authorizing the licence request separately from the playback token, with
different logic. Now you have two entitlement implementations that will diverge. Both must
call the same `EntitlementService`.

## 12. Concurrency limits are a distributed counter

"Two simultaneous streams" is a distributed counting problem. A per-process counter with
twenty pods enforces a limit twenty times higher than intended.

```ts
const streams = new RedisStreamRegistry(redis, { heartbeatTtlSeconds: 90 })
```

Sessions register on start, heartbeat every 30 seconds, and expire if heartbeats stop —
which handles the common case of a viewer whose app was killed without a stop event.

## 13. Heartbeats are the backbone of telemetry

Every player sends a heartbeat every 20–30 seconds carrying position, bitrate, buffer
health and errors. For a million concurrent viewers that is roughly 35,000 writes per
second, continuously.

That single number reshapes the architecture: heartbeats cannot go straight to your primary
database.

## 14. Never write telemetry synchronously

```ts
@Post("/heartbeat")
@Contract({ body: Heartbeat })
async heartbeat(ctx: ContractContext<{ body: typeof Heartbeat }>) {
  await this.jobs.enqueue(ProcessHeartbeat, ctx.request.body)
  return { ok: true }
}
```

The request enqueues and returns. Workers batch and write. If the pipeline backs up,
playback is unaffected — the worst case is stale analytics, not a broken player.

## 15. Resume points need different treatment

Resume position is telemetry the viewer notices. "Continue watching" that is thirty seconds
stale is fine; one that is ten minutes stale is a complaint.

Write resume points to a fast store (Redis) synchronously on the heartbeat path, and
persist to the database periodically. Correctness here is "recent enough", not "durable
immediately".

## 16. Fan-out for live progress

When a viewer resumes on another device, that device should see the current position. With
several pods, a local event bus is not enough:

```ts
const bridge = new RedisEventBridge(bus, { channel: "playback" })
await bridge.start()
```

The bridge stamps its own origin so an instance never re-processes its own emissions, and
remote events arrive through the local bus with its normal retry semantics.

## 17. The home page is precomputed

A personalized home page with fifteen rows cannot be assembled per request. Precompute per
profile segment, cache aggressively, and personalize the ordering at read time from a small
per-profile signal set.

The economics: assembling per request costs a database round trip per row. Precomputing
turns fifteen queries into one cache read.

## 18. Recommendations are asynchronous by nature

Model training and candidate generation happen offline; serving reads a precomputed list.
The API surface is a lookup, not a computation.

```ts
const rail = await cache.get(`rail:${profileId}:because-you-watched`, {
  ttlMs: 15 * 60_000,
  staleWhileRevalidateMs: 60 * 60_000,
  load: () => recommendations.forProfile(profileId),
})
```

Stale-while-revalidate matters here: a slightly outdated rail is invisible to the user, a
slow one is not.

## 19. Search needs its own index

Postgres `LIKE` does not survive contact with real users, who misspell titles, search in
other languages, and expect "the office" to find "The Office".

Index into a search engine, updated by the same events that update the read model. Search
being briefly behind is acceptable; search being wrong is not.

## 20. Events are the spine

Publishing, availability changes, entitlement changes and playback starts all become
events:

```ts
const TitlePublished = event("TitlePublished", { titleId: uuid(), at: iso() })
const AvailabilityChanged = event("AvailabilityChanged", { titleId: uuid(), territory: string() })
```

The read model, search index, cache invalidation and recommendation pipeline all consume
them. Adding a new consumer does not touch the producer, which is the point.

## 21. Publish through the outbox, always

Content publishing writes to the database and must notify everything downstream. Doing both
in sequence is the dual-write problem: the row commits and the event is lost, or the event
fires and the transaction rolls back.

```ts
await db.transaction(async (tx) => {
  await titles.update(titleId, { status: "published" }, tx)
  await outbox.publish(TitlePublished({ titleId, at: now }), { transaction: tx })
})
```

The event is a row in the same transaction. A rollback takes it with it; a commit makes it
durable before delivery.

## 22. Idempotent consumers, without exception

Delivery is at-least-once, so every consumer must tolerate seeing the same event twice.
Cache invalidation is naturally idempotent; incrementing a counter is not.

The event's `id` is the deduplication key. Use it.

## 23. Premiere night is a different system

A premiere or live sports event does not scale traffic — it steps it. Ten times normal load
in ninety seconds, with everyone hitting the same title.

What breaks first, in order: the cache (cold for the new title), the entitlement service
(no cached decisions), the concurrency counter (write contention on one key), and the
manifest service.

## 24. Pre-warming is the cheapest mitigation

Before a scheduled premiere, warm the caches: the title, its availability, its manifests,
its artwork. A scheduled job an hour ahead converts a stampede into normal traffic.

You know the schedule — this is one of the rare cases where load is genuinely predictable.

## 25. Shed load deliberately at the edges

Under extreme load, degrade in a chosen order rather than at random:

1. Recommendations become generic rather than personalized.
2. Non-essential rails disappear from the home page.
3. Telemetry sampling drops to 10%.
4. Playback and entitlements are never degraded.

Decide the order in advance; during an incident nobody has time to.

## 26. Multi-region, and what it costs

Streaming is global, so latency argues for multiple regions. Consistency argues against.
The workable split:

- Read models and caches: replicated per region, eventually consistent.
- Entitlement decisions: computed regionally from replicated subscription state.
- Writes with money attached: one primary region.

## 27. Geo-blocking must be server-side

Territory comes from an IP lookup on the server, never from a client-supplied field. Any
client-provided country is an attacker-provided country.

VPN detection is an arms race you will not win outright; contractually, what matters is
that you enforced the check server-side with a reputable data source.

## 28. Device management

Accounts have devices; plans limit registered devices; users must be able to see and remove
them. Two rules:

- Deactivating a device must revoke its refresh tokens immediately.
- Device limits are enforced at registration, not at playback — failing at playback time is
  a confusing experience.

## 29. Downloads change the entitlement model

Offline playback means a licence that outlives the session. That requires a longer-lived
key, a rental window, a device-bound licence, and periodic renewal when the app comes
online.

It also means revocation is no longer immediate, which is a business decision to make
consciously, not an implementation detail.

## 30. Quality of experience is a product metric

Startup time, rebuffer ratio, average bitrate and playback failure rate are the numbers
that predict churn far better than server-side latency.

They come from the telemetry stream, which is another reason that pipeline is
infrastructure rather than an afterthought.

## 31. What to alert on

Alert on things a customer would notice:

- Playback failure rate above baseline.
- Entitlement service p99 above its budget.
- Licence acquisition error rate.
- Heartbeat pipeline lag.

Do not alert on CPU. Somebody will silence it, and then they will silence the next one too.

## 32. Testing the parts that matter

Entitlement logic deserves exhaustive table-driven tests: every combination of subscription
state, territory, tier, window and device class. It is pure logic with no I/O, so the tests
are fast and there is no excuse.

```ts
test.each(ENTITLEMENT_MATRIX)("%s", async (scenario) => {
  expect(await entitlements.check(scenario.request)).toMatchObject(scenario.expected)
})
```

## 33. The architecture in one paragraph

A read-optimized catalogue behind aggressive caching; a small, exhaustively tested
entitlement service on the hot path; short-lived signed playback tokens issued fresh; an
asynchronous telemetry pipeline that can lag without affecting playback; events as the
spine connecting publishing to every read model; and a deliberate degradation order for the
nights when ten times the usual audience arrives at once.

## 34. What part four adds

Streaming tolerates eventual consistency almost everywhere — a stale rail is invisible.
Money does not. Part four builds a financial system where losing an effect is unacceptable,
every number must reconcile, and "eventually" is not a guarantee anyone will accept.
