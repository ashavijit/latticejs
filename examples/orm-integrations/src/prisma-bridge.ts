import type { Repository } from "@latticejs/data"
import type { EventInstance, OutboxRecord } from "@latticejs/events"

export interface PrismaTxClientLike {
  $executeRawUnsafe?(query: string, ...values: unknown[]): Promise<number>
  outboxRow: {
    create(args: {
      data: {
        id: string
        eventName: string
        payload: unknown
        occurredAt: string
        correlation: unknown
        deliveredAt: null
        attempts: number
      }
    }): Promise<unknown>
  }
}

export interface PrismaClientLike<Tx extends PrismaTxClientLike = PrismaTxClientLike> {
  $transaction<R>(fn: (tx: Tx) => Promise<R>): Promise<R>
}

/**
 * Enrolls Prisma interactive `$transaction` writes with LatticeJS {@link OutboxRecord}
 * persistence so domain rows and outbox events commit or roll back atomically inside
 * Prisma's transaction boundary.
 */
export async function withPrismaOutbox<Tx extends PrismaTxClientLike, R>(
  prisma: PrismaClientLike<Tx>,
  fn: (tx: Tx, publish: (event: EventInstance) => Promise<void>) => Promise<R>,
): Promise<R> {
  return prisma.$transaction(async (tx) => {
    const publish = async (instance: EventInstance): Promise<void> => {
      await tx.outboxRow.create({
        data: {
          id: instance.id,
          eventName: instance.name,
          payload: instance.payload,
          occurredAt: instance.occurredAt,
          correlation: instance.correlation ?? null,
          deliveredAt: null,
          attempts: 0,
        },
      })
    }
    return fn(tx, publish)
  })
}

/** Adapts a Prisma outbox model delegate to Lattice's {@link Repository<OutboxRecord>} for relay polling. */
export function prismaOutboxRepository(model: {
  findMany(args: unknown): Promise<OutboxRecord[]>
  create(args: { data: OutboxRecord }): Promise<OutboxRecord>
  update(args: { where: { id: string }; data: Partial<OutboxRecord> }): Promise<OutboxRecord>
}): Pick<Repository<OutboxRecord>, "findMany" | "create" | "update"> {
  return {
    findMany: (criteria = {}) => model.findMany({ where: criteria }),
    create: (input) => model.create({ data: input as OutboxRecord }),
    update: (id, patch) => model.update({ where: { id }, data: patch }),
  }
}
