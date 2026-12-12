import { Application, Module, type ModuleRef, workflowId } from "@latticejs/core"
import { string, uuid } from "@latticejs/data"
import {
  defineWorkflow,
  EventsModule,
  event,
  InMemoryWorkflowStore,
  WORKFLOW_ENGINE,
  WorkflowEngine,
  WorkflowFailed,
  WorkflowsModule,
} from "@latticejs/events"
import { describe, expect, it, vi } from "vitest"

const BOOT = { silent: true, shutdownHooks: false } as const
const FAST = { retry: { attempts: 3, delayMs: () => 0 } }

describe("defineWorkflow()", () => {
  it("rejects empty and duplicate step names", () => {
    expect(() => defineWorkflow({ name: "w", steps: [] })).toThrowError(/no steps/)
    expect(() =>
      defineWorkflow({
        name: "w",
        steps: [
          { name: "a", run: () => undefined },
          { name: "a", run: () => undefined },
        ],
      }),
    ).toThrowError(/twice/)
  })

  it("takes the trigger from an event definition or a plain name", () => {
    const Signed = event("wf.Signed", { id: uuid() })
    expect(
      defineWorkflow({ name: "a", trigger: Signed, steps: [{ name: "s", run: () => 1 }] }).trigger,
    ).toBe("wf.Signed")
    expect(
      defineWorkflow({ name: "b", trigger: "other", steps: [{ name: "s", run: () => 1 }] }).trigger,
    ).toBe("other")
  })
})

describe("WorkflowEngine", () => {
  it("runs steps in order, threading results, and persists the completed run", async () => {
    const store = new InMemoryWorkflowStore()
    const engine = new WorkflowEngine(store, FAST)
    const order: string[] = []

    const Checkout = defineWorkflow<{ amount: number }>({
      name: "checkout",
      steps: [
        {
          name: "reserve",
          run: ({ input }) => {
            order.push("reserve")
            return { reservationId: `res-${input.amount}` }
          },
        },
        {
          name: "charge",
          run: ({ input, results }) => {
            order.push("charge")
            const reservation = results["reserve"] as { reservationId: string }
            return `charged ${input.amount} against ${reservation.reservationId}`
          },
        },
      ],
    })

    const record = await engine.start(Checkout, { amount: 42 })

    expect(order).toEqual(["reserve", "charge"])
    expect(record.status).toBe("completed")
    expect(record.results["charge"]).toBe("charged 42 against res-42")

    const persisted = await store.findById(record.id)
    expect(persisted?.status).toBe("completed")
    expect(persisted?.currentStep).toBe(2)
  })

  it("retries a step per its policy before giving up", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowStore(), FAST)
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("transient"))
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValue("ok")

    const Flaky = defineWorkflow({ name: "flaky", steps: [{ name: "only", run }] })

    const record = await engine.start(Flaky, {})
    expect(record.status).toBe("completed")
    expect(run).toHaveBeenCalledTimes(3)
  })

  it("compensates completed steps in reverse on failure", async () => {
    const store = new InMemoryWorkflowStore()
    const engine = new WorkflowEngine(store, FAST)
    const undone: string[] = []

    const Doomed = defineWorkflow({
      name: "doomed",
      steps: [
        { name: "one", run: () => 1, compensate: () => void undone.push("one") },
        { name: "two", run: () => 2, compensate: () => void undone.push("two") },
        {
          name: "three",
          retry: { attempts: 2, delayMs: () => 0 },
          run: () => {
            throw new Error("hard failure")
          },
        },
      ],
    })

    const failure = await engine.start(Doomed, {}).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(WorkflowFailed)
    const failed = failure as WorkflowFailed
    expect(failed.step).toBe("three")
    expect(failed.compensated).toBe(true)
    expect(undone).toEqual(["two", "one"])

    const [record] = await store.findMany({ workflowName: "doomed" })
    expect(record?.status).toBe("compensated")
    expect(record?.error).toBe("hard failure")
  })

  it("marks the run failed when a compensation itself throws", async () => {
    const store = new InMemoryWorkflowStore()
    const engine = new WorkflowEngine(store, FAST)

    const Wf = defineWorkflow({
      name: "bad-comp",
      steps: [
        {
          name: "one",
          run: () => 1,
          compensate: () => {
            throw new Error("cannot undo")
          },
        },
        {
          name: "two",
          retry: { attempts: 1 },
          run: () => {
            throw new Error("boom")
          },
        },
      ],
    })

    const failure = (await engine.start(Wf, {}).catch((error: unknown) => error)) as WorkflowFailed
    expect(failure.compensated).toBe(false)
    expect(failure.compensationErrors).toEqual([{ step: "one", message: "cannot undo" }])

    const [record] = await store.findMany({ workflowName: "bad-comp" })
    expect(record?.status).toBe("failed")
  })

  it("resumes an interrupted run from its recorded step with its remaining retry budget", async () => {
    const store = new InMemoryWorkflowStore()
    const ran: string[] = []

    const Wf = defineWorkflow({
      name: "resumable",
      steps: [
        { name: "one", run: () => void ran.push("one") },
        { name: "two", run: () => void ran.push("two") },
      ],
    })

    // A run that crashed after completing step one: status still running, currentStep 1.
    await store.create({
      id: "run_crashed",
      workflowName: "resumable",
      status: "running",
      input: {},
      results: { one: null },
      currentStep: 1,
      attempts: 0,
      error: null,
      correlation: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const engine = new WorkflowEngine(store, FAST)
    engine.register(Wf)

    expect(await engine.resume()).toBe(1)
    expect(ran).toEqual(["two"])
    expect((await store.findById("run_crashed"))?.status).toBe("completed")
  })

  it("finishes compensation for a run that crashed mid-unwind", async () => {
    const store = new InMemoryWorkflowStore()
    const undone: string[] = []

    const Wf = defineWorkflow({
      name: "half-unwound",
      steps: [
        { name: "one", run: () => 1, compensate: () => void undone.push("one") },
        { name: "two", run: () => 2, compensate: () => void undone.push("two") },
        { name: "three", run: () => 3 },
      ],
    })

    // Crashed while compensating: step two already undone (currentStep back to 1).
    await store.create({
      id: "run_unwinding",
      workflowName: "half-unwound",
      status: "compensating",
      input: {},
      results: { one: null, two: null },
      currentStep: 1,
      attempts: 0,
      error: "boom",
      correlation: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const engine = new WorkflowEngine(store, FAST)
    engine.register(Wf)

    expect(await engine.resume()).toBe(1)
    expect(undone).toEqual(["one"])
    expect((await store.findById("run_unwinding"))?.status).toBe("compensated")
  })

  it("uses a caller-supplied run id as the idempotency handle", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowStore(), FAST)
    const Wf = defineWorkflow({ name: "once", steps: [{ name: "s", run: () => 1 }] })

    await engine.start(Wf, {}, { runId: "run_fixed" })
    await expect(engine.start(Wf, {}, { runId: "run_fixed" })).rejects.toThrowError(
      /already exists/,
    )
  })
})

describe("WorkflowsModule", () => {
  const TenantSignedUp = event("wf.TenantSignedUp", { tenantId: uuid(), email: string() })
  const PAYLOAD = { tenantId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", email: "a@example.com" }

  function build(provisioned: string[]) {
    const Provision = defineWorkflow<{ tenantId: string; email: string }>({
      name: "provision-tenant",
      trigger: TenantSignedUp,
      steps: [{ name: "provision", run: ({ input }) => void provisioned.push(input.tenantId) }],
    })

    @Module({
      name: "app",
      imports: [
        EventsModule.forRoot({ events: [TenantSignedUp] }),
        WorkflowsModule.forRoot({ workflows: [Provision], ...FAST }),
      ],
    })
    class AppModule {}

    return AppModule as ModuleRef
  }

  it("puts workflows in the graph with their steps and trigger edge", async () => {
    const { graph } = await Application.inspect(build([]))

    const node = graph.workflows.find((entry) => entry.id === workflowId("provision-tenant"))
    expect(node).toMatchObject({ steps: ["provision"], trigger: "wf.TenantSignedUp" })

    const edge = graph.dependencies.find((entry) => entry.kind === "triggers")
    expect(edge).toMatchObject({
      from: "event:wf.TenantSignedUp",
      to: "workflow:provision-tenant",
    })
  })

  it("starts one run per triggering event, deduplicating redelivery by event id", async () => {
    const provisioned: string[] = []
    const app = await Application.create(build(provisioned), BOOT)
    const { EVENT_BUS } = await import("@latticejs/events")
    const bus = await app.resolve(EVENT_BUS)

    const instance = TenantSignedUp(PAYLOAD)
    await bus.emit(instance)
    await bus.emit(
      TenantSignedUp.from(PAYLOAD, { id: instance.id, occurredAt: instance.occurredAt }),
    )
    await vi.waitFor(() => {
      expect(provisioned.length).toBeGreaterThan(0)
    })

    expect(provisioned).toEqual([PAYLOAD.tenantId])

    const engine = await app.resolve(WORKFLOW_ENGINE)
    expect(engine.definition("provision-tenant")).toBeDefined()

    await app.close()
  })
})

describe("workflow regressions", () => {
  it("scopes triggered runIds per workflow so multiple workflows can trigger from the same event", async () => {
    const OrderPlaced = event("wf.OrderPlaced", { orderId: string() })
    const ran: string[] = []

    const Billing = defineWorkflow<{ orderId: string }>({
      name: "billing",
      trigger: OrderPlaced,
      steps: [{ name: "bill", run: ({ input }) => void ran.push(`bill:${input.orderId}`) }],
    })
    const Shipping = defineWorkflow<{ orderId: string }>({
      name: "shipping",
      trigger: OrderPlaced,
      steps: [{ name: "ship", run: ({ input }) => void ran.push(`ship:${input.orderId}`) }],
    })

    @Module({
      name: "app",
      imports: [
        EventsModule.forRoot({ events: [OrderPlaced] }),
        WorkflowsModule.forRoot({ workflows: [Billing, Shipping], ...FAST }),
      ],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    const { EVENT_BUS } = await import("@latticejs/events")
    const bus = await app.resolve(EVENT_BUS)

    await bus.emit(OrderPlaced({ orderId: "ord_1" }))
    await vi.waitFor(() => {
      expect(ran.sort()).toEqual(["bill:ord_1", "ship:ord_1"])
    })

    await app.close()
  })

  it("re-executes an interrupted attempts:1 step on resume()", async () => {
    const store = new InMemoryWorkflowStore()
    const ran: string[] = []

    const Wf = defineWorkflow({
      name: "single-attempt",
      steps: [{ name: "only", retry: { attempts: 1 }, run: () => void ran.push("only") }],
    })

    // Crashed mid-flight during its only attempt
    await store.create({
      id: "run_interrupted",
      workflowName: "single-attempt",
      status: "running",
      input: {},
      results: {},
      currentStep: 0,
      attempts: 1,
      attemptStatus: "running",
      compensationErrors: [],
      error: null,
      correlation: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const engine = new WorkflowEngine(store, FAST)
    engine.register(Wf)

    expect(await engine.resume()).toBe(1)
    expect(ran).toEqual(["only"])
    expect((await store.findById("run_interrupted"))?.status).toBe("completed")
  })

  it("preserves persisted compensationErrors across crashes mid-compensation", async () => {
    const store = new InMemoryWorkflowStore()
    const undone: string[] = []

    const Wf = defineWorkflow({
      name: "comp-crash",
      steps: [
        { name: "one", run: () => 1, compensate: () => void undone.push("one") },
        { name: "two", run: () => 2, compensate: () => void undone.push("two") },
      ],
    })

    // Step two's compensation already failed before the crash
    await store.create({
      id: "run_comp_crash",
      workflowName: "comp-crash",
      status: "compensating",
      input: {},
      results: { one: 1, two: 2 },
      currentStep: 1,
      attempts: 0,
      compensationErrors: [{ step: "two", message: "comp-two-failed" }],
      error: "boom",
      correlation: null,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const engine = new WorkflowEngine(store, FAST)
    engine.register(Wf)

    expect(await engine.resume()).toBe(1)
    expect(undone).toEqual(["one"])
    const record = await store.findById("run_comp_crash")
    expect(record?.status).toBe("failed")
    expect(record?.compensationErrors).toEqual([{ step: "two", message: "comp-two-failed" }])
  })

  it("restores correlation into currentContext() during workflow step execution", async () => {
    const { currentContext } = await import("@latticejs/core")
    const store = new InMemoryWorkflowStore()
    const engine = new WorkflowEngine(store, FAST)
    let seenRequestId: string | undefined

    const Wf = defineWorkflow({
      name: "correlated",
      steps: [
        {
          name: "check",
          run: () => {
            seenRequestId = currentContext()?.requestId
          },
        },
      ],
    })

    await engine.start(
      Wf,
      {},
      {
        correlation: { requestId: "req_wf_123", traceId: "a".repeat(32), spanId: "b".repeat(16) },
      },
    )
    expect(seenRequestId).toBe("req_wf_123")
  })

  it("delivers events buffered during bootstrap to triggered workflows", async () => {
    const { Injectable } = await import("@latticejs/core")
    const { EVENT_BUS } = await import("@latticejs/events")
    const BootEvent = event("wf.BootEvent", { id: string() })
    const handled: string[] = []

    const BootWf = defineWorkflow<{ id: string }>({
      name: "boot-wf",
      trigger: BootEvent,
      steps: [{ name: "run", run: ({ input }) => void handled.push(input.id) }],
    })

    @Injectable({ deps: [EVENT_BUS] })
    class EarlyEmitter {
      constructor(private readonly bus: import("@latticejs/events").EventBus) {}
      async onModuleInit(): Promise<void> {
        await this.bus.emit(BootEvent({ id: "early-1" }))
      }
    }

    @Module({
      name: "app",
      imports: [
        EventsModule.forRoot({ events: [BootEvent] }),
        WorkflowsModule.forRoot({ workflows: [BootWf], ...FAST }),
      ],
      providers: [EarlyEmitter],
    })
    class AppModule {}

    const app = await Application.create(AppModule, BOOT)
    await vi.waitFor(() => {
      expect(handled).toEqual(["early-1"])
    })
    await app.close()
  })
})
