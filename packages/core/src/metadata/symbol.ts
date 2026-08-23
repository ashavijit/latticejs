const SymbolWithMetadata = Symbol as { metadata?: symbol }

SymbolWithMetadata.metadata ??= Symbol.for("Symbol.metadata")

/**
 * The well-known `Symbol.metadata` key, polyfilled when the host runtime predates it.
 *
 * Importing this module has the side effect of installing the polyfill, so any module that
 * defines or reads decorator metadata must import it before evaluating decorated classes.
 */
export const METADATA_SYMBOL: symbol = SymbolWithMetadata.metadata as symbol
