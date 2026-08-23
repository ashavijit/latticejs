/**
 * Slots stages use to communicate with the transport's serialization step.
 *
 * Compression and ETag are not onion stages: they need the serialized body, which only exists
 * after the handler returns. They register a policy here instead, so they still appear in the
 * pipeline and in the graph while acting at the right moment.
 */
export const ABORT_CONTROLLER = Symbol.for("latticejs.http.abort")
export const COMPRESSION_POLICY = Symbol.for("latticejs.http.compression")
export const ETAG_POLICY = Symbol.for("latticejs.http.etag")
export const TIMED_OUT = Symbol.for("latticejs.http.timedOut")
