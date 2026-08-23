import { InMemoryRepository } from "./memory-repository.js"
import type { WorkflowRunRecord } from "./workflow-engine.js"

/** The default, process-lifetime store for workflow runs. See {@link InMemoryRepository}. */
export class InMemoryWorkflowStore extends InMemoryRepository<WorkflowRunRecord> {}
