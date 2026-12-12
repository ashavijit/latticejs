import { Application, Module, type ModuleRef, queueId } from "@latticejs/core"
import { string, ValidationError } from "@latticejs/data"
import {
  defineQueue,
  defineWorker,
  InMemoryRepository,
  JOB_QUEUE,
  JobQueue,
  type JobRecord,
  QueuesModule,
} from "@latticejs/events"
import { describe, expect, it, vi } from "vitest"

const BOOT = { silent: true, shutdownHooks: false } as const
const FAST = { pollMs: 5, retry: { attempts: 3, delayMs: () => 0 } }

describe("defineQueue()", () => {
  it("validates payloads against the contract at enqueue time", async () => {
    const SendEmail = defineQueue("send-email", { to: string(), subject: string() })
    const jobs = new JobQueue(new InMemoryRepository<JobRecord>(), FAST)
    jobs.registerQueue(SendEmail)

    await expect(jobs.enqueue(SendEmail, { to: 1, subject: "x" } as never)).rejects.toThrowError(
      ValidationError,
    )

    const job = await jobs.enqueue(SendEmail, { to: "a@example.com", subject: "hi" })
    expect(job.status).toBe("pending")
    expect(job.queue).toBe("send-email")
  })
})

describe("JobQueue", () => {
  it("processes a job exactly once on the happy path", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, FAST)
    const Work = defineQueue("work")
    const handled: unknown[] = []

    jobs.registerWorker({
      queue: Work,
      handle: ({ payload, jobId }) => void handled.push([payload, jobId]),
    })

    const job = await jobs.enqueue(Work, { n: 1 })
    expect(await jobs.drainOnce()).toBe(1)

    expect(handled).toEqual([[{ n: 1 }, job.id]])
    expect((await store.findById(job.id))?.status).toBe("completed")
    expect(await jobs.drainOnce()).toBe(0)
  })

  it("retries with backoff and dead-letters past the budget", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, FAST)
    const Work = defineQueue("flaky")
    const handle = vi.fn().mockRejectedValue(new Error("downstream down"))

    jobs.registerWorker({ queue: Work, handle, retry: { attempts: 2, delayMs: () => 0 } })

    const job = await jobs.enqueue(Work, {}, { attempts: 2 })
    await jobs.drainOnce()
    expect((await store.findById(job.id))?.status).toBe("pending")

    await jobs.drainOnce()
    const failed = await store.findById(job.id)
    expect(failed?.status).toBe("failed")
    expect(failed?.lastError).toBe("downstream down")
    expect(handle).toHaveBeenCalledTimes(2)

    expect(await jobs.retryFailed("flaky")).toBe(1)
    expect((await store.findById(job.id))?.status).toBe("pending")
  })

  it("honours delayed jobs", async () => {
    const jobs = new JobQueue(new InMemoryRepository<JobRecord>(), FAST)
    const Work = defineQueue("delayed")
    const handled: number[] = []
    jobs.registerWorker({ queue: Work, handle: () => void handled.push(1) })

    await jobs.enqueue(Work, {}, { delayMs: 60_000 })
    expect(await jobs.drainOnce()).toBe(0)
    expect(handled).toEqual([])
  })

  it("deduplicates by idempotency key", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, FAST)
    const Work = defineQueue("dedupe")
    jobs.registerQueue(Work)

    const first = await jobs.enqueue(Work, { n: 1 }, { idempotencyKey: "job_once" })
    const second = await jobs.enqueue(Work, { n: 2 }, { idempotencyKey: "job_once" })

    expect(second.id).toBe(first.id)
    expect(await store.count()).toBe(1)
  })

  it("recovers jobs left active by a crashed process", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const now = new Date().toISOString()
    await store.create({
      id: "job_stuck",
      queue: "work",
      payload: {},
      status: "active",
      attempts: 1,
      maxAttempts: 3,
      runAt: now,
      lastError: null,
      correlation: null,
      createdAt: now,
      updatedAt: now,
    })

    const jobs = new JobQueue(store, FAST)
    expect(await jobs.recover()).toBe(1)
    expect((await store.findById("job_stuck"))?.status).toBe("pending")
  })

  it("respects per-worker concurrency", async () => {
    const jobs = new JobQueue(new InMemoryRepository<JobRecord>(), FAST)
    const Work = defineQueue("bounded")
    let concurrent = 0
    let peak = 0

    jobs.registerWorker({
      queue: Work,
      concurrency: 2,
      handle: async () => {
        concurrent += 1
        peak = Math.max(peak, concurrent)
        await new Promise((resolve) => setTimeout(resolve, 10))
        concurrent -= 1
      },
    })

    for (let index = 0; index < 5; index += 1) await jobs.enqueue(Work, { index })

    // One pass claims at most `concurrency` jobs; drain repeatedly until done.
    while ((await jobs.drainOnce()) > 0) {
      // draining
    }
    expect(peak).toBeLessThanOrEqual(2)
  })
})

describe("QueuesModule", () => {
  const SendEmail = defineQueue("send-email", { to: string(), subject: string() })

  function build(sent: string[]) {
    @Module({
      name: "app",
      imports: [
        QueuesModule.forRoot({
          pollMs: 5,
          retry: { attempts: 2, delayMs: () => 0 },
          workers: [
            defineWorker({
              queue: SendEmail,
              concurrency: 2,
              handle: ({ payload }) => void sent.push(payload.to),
            }),
          ],
        }),
      ],
    })
    class AppModule {}
    return AppModule as ModuleRef
  }

  it("puts queues in the graph with their worker counts", async () => {
    const { graph } = await Application.inspect(build([]))
    const node = graph.queues.find((entry) => entry.id === queueId("send-email"))
    expect(node).toMatchObject({ name: "send-email", workers: 2 })
  })

  it("processes enqueued jobs end to end through a booted application", async () => {
    const sent: string[] = []
    const app = await Application.create(build(sent), BOOT)
    const jobs = await app.resolve(JOB_QUEUE)

    await jobs.enqueue(SendEmail, { to: "a@example.com", subject: "hello" })

    await vi.waitFor(() => {
      expect(sent).toEqual(["a@example.com"])
    })

    await app.close()
    expect(jobs.active).toBe(0)
  })
})

describe("JobQueue regressions", () => {
  it("honors worker-level retry.attempts without needing per-job attempts", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, { pollMs: 5, retry: { attempts: 3, delayMs: () => 0 } })
    const Work = defineQueue("worker-retry")
    const handle = vi.fn().mockRejectedValue(new Error("fail"))

    jobs.registerWorker({ queue: Work, handle, retry: { attempts: 5, delayMs: () => 0 } })

    const job = await jobs.enqueue(Work, {})
    for (let i = 0; i < 5; i += 1) await jobs.drainOnce()

    expect(handle).toHaveBeenCalledTimes(5)
    expect((await store.findById(job.id))?.status).toBe("failed")
  })

  it("scopes idempotencyKey per queue and handles concurrent enqueue races", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, FAST)
    const Q1 = defineQueue("q1")
    const Q2 = defineQueue("q2")

    const a = await jobs.enqueue(Q1, { n: 1 }, { idempotencyKey: "same-key" })
    const b = await jobs.enqueue(Q2, { n: 2 }, { idempotencyKey: "same-key" })
    expect(a.id).not.toBe(b.id)
    expect(await store.count()).toBe(2)

    // Concurrent duplicate enqueue race
    const [r1, r2] = await Promise.all([
      jobs.enqueue(Q1, { n: 10 }, { idempotencyKey: "race-key" }),
      jobs.enqueue(Q1, { n: 11 }, { idempotencyKey: "race-key" }),
    ])
    expect(r1.id).toBe(r2.id)
  })

  it("only recovers active jobs with expired leases unless force: true", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const now = Date.now()
    await store.create({
      id: "job_live",
      queue: "work",
      payload: {},
      status: "active",
      attempts: 1,
      maxAttempts: 3,
      runAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(now + 60_000).toISOString(),
      lastError: null,
      correlation: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    })
    await store.create({
      id: "job_expired",
      queue: "work",
      payload: {},
      status: "active",
      attempts: 1,
      maxAttempts: 3,
      runAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(now - 1_000).toISOString(),
      lastError: null,
      correlation: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    })

    const jobs = new JobQueue(store, FAST)
    expect(await jobs.recover()).toBe(1)
    expect((await store.findById("job_expired"))?.status).toBe("pending")
    expect((await store.findById("job_live"))?.status).toBe("active")

    expect(await jobs.recover({ force: true })).toBe(1)
    expect((await store.findById("job_live"))?.status).toBe("pending")
  })

  it("does not head-of-line block fast queues behind a slow queue", async () => {
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, { pollMs: 5, retry: { attempts: 1, delayMs: () => 0 } })
    const Slow = defineQueue("slow")
    const Fast = defineQueue("fast")
    let releaseSlow!: () => void
    const fastDone: number[] = []

    jobs.registerWorker({
      queue: Slow,
      handle: () =>
        new Promise<void>((resolve) => {
          releaseSlow = resolve
        }),
    })
    jobs.registerWorker({
      queue: Fast,
      handle: ({ payload }) => void fastDone.push((payload as { n: number }).n),
    })

    await jobs.enqueue(Slow, {})
    jobs.start()

    await vi.waitFor(() => {
      expect(releaseSlow).toBeTypeOf("function")
    })

    await jobs.enqueue(Fast, { n: 1 })
    await jobs.enqueue(Fast, { n: 2 })

    await vi.waitFor(() => {
      expect(fastDone).toEqual([1, 2])
    })

    releaseSlow()
    await jobs.stop()
  })

  it("propagates correlation into currentContext() inside worker.handle() and honors stop() timeout", async () => {
    const { createContext, currentContext, runInContext } = await import("@latticejs/core")
    const store = new InMemoryRepository<JobRecord>()
    const jobs = new JobQueue(store, FAST)
    const Correlated = defineQueue("correlated")
    let seenRequestId: string | undefined

    jobs.registerWorker({
      queue: Correlated,
      handle: () => {
        seenRequestId = currentContext()?.requestId
      },
    })

    const ctx = createContext({
      container: undefined as never,
      scope: undefined as never,
      logger: { child: () => ({}) } as never,
      correlation: { requestId: "req_job_99", traceId: "c".repeat(32), spanId: "d".repeat(16) },
    })

    await runInContext(ctx, () => jobs.enqueue(Correlated, {}))
    await jobs.drainOnce()
    expect(seenRequestId).toBe("req_job_99")

    // stop() respects shutdownTimeoutMs when a job hangs
    const Hanging = defineQueue("hanging")
    let releaseHang!: () => void
    jobs.registerWorker({
      queue: Hanging,
      handle: () =>
        new Promise<void>((resolve) => {
          releaseHang = resolve
        }),
    })
    await jobs.enqueue(Hanging, {})
    jobs.start()
    await vi.waitFor(() => {
      expect(releaseHang).toBeTypeOf("function")
    })

    const start = Date.now()
    await jobs.stop(30)
    expect(Date.now() - start).toBeLessThan(200)
    releaseHang()
  })
})
