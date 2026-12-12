import {
  Application,
  type Context,
  createContext,
  Injectable,
  Module,
  type ModuleRef,
  runInContext,
} from "@latticejs/core"
import { createTestDatabase, string, uuid, ValidationError } from "@latticejs/data"
import {
  defineHandler,
  EVENT_BUS,
  EventBus,
  type EventInstance,
  EventsModule,
  event,
  Outbox,
  type OutboxRecord,
  publishAfterCommit,
} from "@latticejs/events"
import { describe, expect, it, vi } from "vitest"

const BOOT = { silent: true, shutdownHooks: false } as const
const FAST = { retry: { attempts: 3, delayMs: () => 1 } }

const UserCreated = event("UserCreated", { userId: uuid(), email: string() })
const VALID = { userId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", email: "a@example.com" }

async function boot(root: ModuleRef) {
  const app = await Application.create(root, BOOT)
  return { app, bus: await app.resolve(EVENT_BUS) }
}

describe("event()", () => {
  it("validates the payload at construction, blaming the producer", () => {
    const instance = UserCreated(VALID)

    expect(instance.name).toBe("UserCreated")
    expect(instance.id).toMatch(/^evt_/)
    expect(instance.payload.email).toBe("a@example.com")

    expect(() => UserCreated({ userId: "nope", email: "" } as never)).toThrowError(ValidationError)
  })

  it("captures the ambient correlation so handler logs join the producer's", async () => {
    const bus = new EventBus()
    const context = createContext({
      container: undefined as never,
      scope: undefined as never,
      logger: { child: () => ({}) } as never,
      correlation: { requestId: "req_origin", traceId: "t".repeat(32), spanId: "s".repeat(16) },
    })

    const instance = runInContext(context, () => UserCreated(VALID))
    expect(instance.correlation?.requestId).toBe("req_origin")
    void bus
  })

  it("reconstructs and re-validates through from()", () => {
    const replayed = UserCreated.from(VALID, {
      id: "evt_fixed",
      occurredAt: "2026-08-23T10:00:00.000Z",
    })

    expect(replayed.id).toBe("evt_fixed")
    expect(replayed.occurredAt).toBe("2026-08-23T10:00:00.000Z")
    expect(() => UserCreated.from({ userId: "bad" })).toThrowError(ValidationError)
    expect(UserCreated.is(replayed)).toBe(true)
  })
})

describe("delivery through the application", () => {
  it("delivers to @OnEvent methods and defineHandler definitions alike", async () => {
    const received: string[] = []

    const { OnEvent } = await import("@latticejs/events")

    @Injectable()
    class Decorated {
      @OnEvent(UserCreated)
      onCreated(instance: EventInstance<{ userId: string; email: string }>): void {
        received.push(`decorated:${instance.payload.email}`)
      }
    }

    const Declarative = defineHandler({
      name: "Declarative",
      event: UserCreated,
      handle: (instance) => {
        received.push(`declarative:${(instance.payload as { email: string }).email}`)
      },
    })

    @Module({
      name: "app",
      imports: [EventsModule.forRoot({ events: [UserCreated] })],
      providers: [Decorated, Declarative],
    })
    class AppModule {}

    const { app, bus } = await boot(AppModule)

    await bus.emit(UserCreated(VALID))

    expect(received.sort()).toEqual(["declarative:a@example.com", "decorated:a@example.com"])

    const node = app.graph.events.find((entry) => entry.id === "event:UserCreated")
    expect(node?.consumers).toHaveLength(2)
    expect(app.graph.dependencies.some((edge) => edge.kind === "consumes")).toBe(true)

    await app.close()
  })

  it("hands handlers a context carrying the producer's correlation", async () => {
    let seen: Context | undefined

    const Probe = defineHandler({
      name: "Probe",
      event: UserCreated,
      handle: (_instance, context) => {
        seen = context
      },
    })

    @Module({ name: "app", imports: [EventsModule.forRoot({})], providers: [Probe] })
    class AppModule {}

    const { app, bus } = await boot(AppModule)

    const origin = createContext({
      container: app.container,
      scope: app.container.createRequestScope(),
      logger: app.logger,
    })

    await runInContext(origin, async () => {
      await bus.emit(UserCreated(VALID))
    })

    expect(seen?.requestId).toBe(origin.requestId)
    expect(seen?.traceId).toBe(origin.traceId)

    await app.close()
  })

  it("one failing handler never affects its siblings or the emitter", async () => {
    const healthy = vi.fn()

    const Failing = defineHandler({
      name: "Failing",
      event: UserCreated,
      retry: FAST.retry,
      handle: () => {
        throw new Error("consumer bug")
      },
    })
    const Healthy = defineHandler({ name: "Healthy", event: UserCreated, handle: healthy })

    @Module({ name: "app", imports: [EventsModule.forRoot({})], providers: [Failing, Healthy] })
    class AppModule {}

    const { app, bus } = await boot(AppModule)

    await expect(bus.emit(UserCreated(VALID))).resolves.toBeUndefined()
    expect(healthy).toHaveBeenCalledOnce()
    expect(bus.deadLetters()).toHaveLength(1)
    expect(bus.deadLetters()[0]).toMatchObject({ handler: "Failing.handle", attempts: 3 })

    await app.close()
  })
})

describe("retry and dead letters", () => {
  function wiredBus(handle: (instance: EventInstance) => Promise<void> | void, retry = FAST.retry) {
    const bus = new EventBus()
    bus.subscribe({
      eventName: "UserCreated",
      handlerName: "probe",
      retry,
      dispatch: async (instance) => handle(instance),
    })
    void bus.start()
    return bus
  }

  it("retries with the policy and succeeds without dead-lettering", async () => {
    let calls = 0
    const bus = wiredBus(() => {
      calls += 1
      if (calls < 3) throw new Error("transient")
    })

    await bus.emit(UserCreated(VALID))

    expect(calls).toBe(3)
    expect(bus.deadLetters()).toHaveLength(0)
    expect(bus.stats()).toMatchObject({ delivered: 1, retried: 2, deadLettered: 0 })
  })

  it("replays dead letters with a fresh budget", async () => {
    let succeed = false
    const bus = wiredBus(() => {
      if (!succeed) throw new Error("still down")
    })

    await bus.emit(UserCreated(VALID))
    expect(bus.deadLetters()).toHaveLength(1)

    succeed = true
    expect(await bus.replayDeadLetters()).toBe(1)
    expect(bus.deadLetters()).toHaveLength(0)
  })

  it("buffers emissions that happen before start and flushes them", async () => {
    const seen = vi.fn()
    const bus = new EventBus()
    bus.subscribe({ eventName: "UserCreated", handlerName: "late", dispatch: async () => seen() })

    await bus.emit(UserCreated(VALID))
    expect(seen).not.toHaveBeenCalled()

    await bus.start()
    expect(seen).toHaveBeenCalledOnce()
  })
})

describe("transactional outbox", () => {
  function outboxFixture() {
    const db = createTestDatabase()
    const repository = db.repository<OutboxRecord>("outbox")
    const bus = new EventBus()
    bus.registerDefinition(UserCreated)
    const delivered: EventInstance[] = []
    bus.subscribe({
      eventName: "UserCreated",
      handlerName: "sink",
      dispatch: async (instance) => {
        delivered.push(instance)
      },
    })
    void bus.start()
    return { db, bus, delivered, outbox: new Outbox(repository, bus, { pollMs: 10 }) }
  }

  it("an event published in a rolled-back transaction never existed", async () => {
    const { db, outbox, delivered } = outboxFixture()

    await expect(
      db.transaction(async (tx) => {
        await outbox.publish(UserCreated(VALID), { transaction: tx })
        throw new Error("business rule failed")
      }),
    ).rejects.toThrowError("business rule failed")

    expect(await outbox.relayOnce()).toBe(0)
    expect(delivered).toHaveLength(0)
  })

  it("a committed event is durable, delivered once and marked", async () => {
    const { db, outbox, delivered } = outboxFixture()
    const instance = UserCreated(VALID)

    await db.transaction(async (tx) => {
      await outbox.publish(instance, { transaction: tx })
    })

    expect(await outbox.relayOnce()).toBe(1)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]?.id).toBe(instance.id)

    expect(await outbox.relayOnce()).toBe(0)
    expect(delivered).toHaveLength(1)
  })

  it("delivers oldest-first and reconstructs through the registered definition", async () => {
    const { db, outbox, delivered } = outboxFixture()

    const second = UserCreated.from(VALID, { occurredAt: "2026-08-23T10:00:01.000Z" })
    const first = UserCreated.from(VALID, { occurredAt: "2026-08-23T10:00:00.000Z" })

    await db.transaction(async (tx) => {
      await outbox.publish(second, { transaction: tx })
      await outbox.publish(first, { transaction: tx })
    })

    await outbox.relayOnce()
    expect(delivered.map((entry) => entry.occurredAt)).toEqual([
      "2026-08-23T10:00:00.000Z",
      "2026-08-23T10:00:01.000Z",
    ])
  })

  it("publishAfterCommit fires only on commit", async () => {
    const { db, bus, delivered } = outboxFixture()

    await expect(
      db.transaction(async (tx) => {
        publishAfterCommit(tx, bus, UserCreated(VALID))
        throw new Error("rolled back")
      }),
    ).rejects.toThrowError("rolled back")
    expect(delivered).toHaveLength(0)

    await db.transaction(async (tx) => {
      publishAfterCommit(tx, bus, UserCreated(VALID))
      expect(delivered).toHaveLength(0)
    })
    expect(delivered).toHaveLength(1)
  })
})

describe("events & outbox regressions", () => {
  it("clamps retry attempts to at least 1", async () => {
    const { resolveRetry } = await import("@latticejs/events")
    expect(resolveRetry({ attempts: 0 }).attempts).toBe(1)
    expect(resolveRetry({ attempts: -5 }).attempts).toBe(1)
    expect(resolveRetry({ attempts: 2.9 }).attempts).toBe(2)
  })

  it("supports unsubscribe(), drops events after stop(), copies deadLetters(), and drains in FIFO order", async () => {
    const bus = new EventBus({ maxDeadLetters: 2 })
    const order: string[] = []

    const unsub = bus.subscribe({
      eventName: "UserCreated",
      handlerName: "fifo",
      dispatch: async (instance) => {
        order.push((instance.payload as { email: string }).email)
        await new Promise((resolve) => setTimeout(resolve, 10))
      },
    })

    await bus.emit(UserCreated({ ...VALID, email: "1@a.com" }))
    await bus.emit(UserCreated({ ...VALID, email: "2@a.com" }))

    const starting = bus.start()
    // Emitted while start() is draining: must queue behind buffered events in FIFO order.
    await bus.emit(UserCreated({ ...VALID, email: "3@a.com" }))
    await starting

    expect(order).toEqual(["1@a.com", "2@a.com", "3@a.com"])

    unsub()
    await bus.emit(UserCreated({ ...VALID, email: "4@a.com" }))
    expect(order).toEqual(["1@a.com", "2@a.com", "3@a.com"])

    // Dead letters are returned as a shallow copy and capped.
    bus.subscribe({
      eventName: "UserCreated",
      handlerName: "fail",
      retry: { attempts: 1 },
      dispatch: async () => {
        throw new Error("boom")
      },
    })
    await bus.emit(UserCreated({ ...VALID, email: "d1@a.com" }))
    await bus.emit(UserCreated({ ...VALID, email: "d2@a.com" }))
    await bus.emit(UserCreated({ ...VALID, email: "d3@a.com" }))
    const letters = bus.deadLetters()
    expect(letters).toHaveLength(2)
    ;(letters as unknown[]).push("mutated")
    expect(bus.deadLetters()).toHaveLength(2)

    await bus.stop()
    const emittedBefore = bus.stats().emitted
    await bus.emit(UserCreated({ ...VALID, email: "after-stop@a.com" }))
    expect(bus.stats().emitted).toBe(emittedBefore)
  })

  it("waits for in-flight deliveries on stop()", async () => {
    const bus = new EventBus()
    let finished = false
    bus.subscribe({
      eventName: "UserCreated",
      handlerName: "slow",
      dispatch: async () => {
        await new Promise((resolve) => setTimeout(resolve, 25))
        finished = true
      },
    })
    await bus.start()

    const emitting = bus.emit(UserCreated(VALID))
    await bus.stop()
    expect(finished).toBe(true)
    await emitting
  })

  it("isolates poison-pill outbox records, guards concurrent relayOnce(), and awaits in-flight pass on stop()", async () => {
    const db = createTestDatabase()
    const repository = db.repository<OutboxRecord>("outbox")
    const bus = new EventBus()
    bus.registerDefinition(UserCreated)
    const delivered: string[] = []
    bus.subscribe({
      eventName: "UserCreated",
      handlerName: "sink",
      dispatch: async (instance) => {
        await new Promise((resolve) => setTimeout(resolve, 15))
        delivered.push(instance.id)
      },
    })
    await bus.start()

    const outbox = new Outbox(repository, bus, { pollMs: 10, maxAttempts: 2 })

    // Poison pill: invalid payload for UserCreated schema
    await repository.create({
      id: "evt_poison",
      eventName: "UserCreated",
      payload: { userId: "not-a-uuid", email: 123 },
      occurredAt: "2026-08-23T10:00:00.000Z",
      correlation: null,
      deliveredAt: null,
      attempts: 0,
    })

    const good = UserCreated.from(VALID, {
      id: "evt_good",
      occurredAt: "2026-08-23T10:00:00.000Z",
    })
    await outbox.publish(good)

    // Concurrent relayOnce calls: second returns 0 without double-delivering
    const [first, second] = await Promise.all([outbox.relayOnce(), outbox.relayOnce()])
    expect(first).toBe(1)
    expect(second).toBe(0)
    expect(delivered).toEqual(["evt_good"])

    // Second pass exhausts poison pill maxAttempts (2) and marks it failedAt
    expect(await outbox.relayOnce()).toBe(0)
    const poison = await repository.findById("evt_poison")
    expect(poison?.failedAt).toBeTypeOf("string")
    expect(poison?.lastError).toBeTypeOf("string")

    // Subsequent pass skips failed poison pill
    expect(await outbox.relayOnce()).toBe(0)
    expect((await repository.findById("evt_poison"))?.attempts).toBe(2)

    // stop() awaits in-flight relayOnce()
    const third = UserCreated.from(VALID, { id: "evt_third" })
    await outbox.publish(third)
    const relay = outbox.relayOnce()
    await outbox.stop()
    expect(delivered).toContain("evt_third")
    await relay
  })
})
