import { AppError, type ErrorDetails } from "@latticejs/core"

interface DatabaseErrorInit {
  details?: ErrorDetails
  cause?: unknown
}

/**
 * Something went wrong talking to the database.
 *
 * Never exposed to a client: a driver message routinely contains a connection string, a
 * schema name, or the offending row.
 */
export class DatabaseError extends AppError {
  override code = "DATABASE_ERROR"
  override status = 500
  override readonly expose = false

  constructor(message: string, init: DatabaseErrorInit = {}) {
    super(message, init)
  }
}

/** A transaction was used after it committed or rolled back. */
export class TransactionSettled extends DatabaseError {
  override code = "TRANSACTION_SETTLED"

  constructor(transactionId: string, action: string) {
    super(`Cannot ${action}: transaction ${transactionId} has already settled.`, {
      details: { transaction: transactionId, action },
    })
  }
}

/** A write was attempted inside a read-only transaction. */
export class TransactionReadOnly extends DatabaseError {
  override code = "TRANSACTION_READ_ONLY"

  constructor(transactionId: string, statement: string) {
    super(`Transaction ${transactionId} is read-only but was given a write.`, {
      details: { transaction: transactionId, statement: statement.slice(0, 200) },
    })
  }
}

/** A uniqueness constraint was violated. Safe to surface as a 409. */
export class UniqueViolation extends AppError {
  override code = "UNIQUE_VIOLATION"
  override status = 409

  constructor(message = "Already exists", init: DatabaseErrorInit = {}) {
    super(message, init)
  }
}

/** A row that was required was not there. */
export class RecordNotFound extends AppError {
  override code = "RECORD_NOT_FOUND"
  override status = 404

  constructor(what: string, id: unknown) {
    super(`${what} not found.`, { details: { id } })
  }
}
