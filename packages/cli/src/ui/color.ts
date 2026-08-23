const CODES = {
  reset: 0,
  bold: 1,
  dim: 2,
  italic: 3,
  underline: 4,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
} as const

export type ColorName = keyof typeof CODES

/** The escape character, written as a code point so no control byte lands in source. */
const ESC = "\u001B"

/**
 * Decides whether to emit ANSI codes.
 *
 * Honours `NO_COLOR` and `FORCE_COLOR` before checking for a TTY, so piping output to a file
 * or a CI log produces plain text without anyone having to pass a flag.
 */
export function supportsColor(stream: { isTTY?: boolean } = process.stdout): boolean {
  if (process.env["NO_COLOR"] !== undefined && process.env["NO_COLOR"] !== "") return false
  if (process.env["FORCE_COLOR"] === "0") return false
  if (process.env["FORCE_COLOR"] !== undefined) return true
  if (process.env["TERM"] === "dumb") return false
  return stream.isTTY === true
}

let enabled = supportsColor()

/** Overrides colour detection, for tests and for `--no-color`. */
export function setColorEnabled(value: boolean): void {
  enabled = value
}

/** Whether colour is currently being emitted. */
export function colorEnabled(): boolean {
  return enabled
}

function wrap(name: ColorName, text: string): string {
  return enabled ? `${ESC}[${CODES[name]}m${text}${ESC}[${CODES.reset}m` : text
}

/** ANSI helpers. Each is a no-op when colour is disabled. */
export const color = {
  bold: (text: string) => wrap("bold", text),
  dim: (text: string) => wrap("dim", text),
  italic: (text: string) => wrap("italic", text),
  underline: (text: string) => wrap("underline", text),
  red: (text: string) => wrap("red", text),
  green: (text: string) => wrap("green", text),
  yellow: (text: string) => wrap("yellow", text),
  blue: (text: string) => wrap("blue", text),
  magenta: (text: string) => wrap("magenta", text),
  cyan: (text: string) => wrap("cyan", text),
  gray: (text: string) => wrap("gray", text),
}

/** Length of a string as rendered, ignoring ANSI escapes. */
export function visibleLength(text: string): number {
  return stripAnsi(text).length
}

const ANSI = new RegExp(`${ESC}\\[[0-9;]*m`, "g")

/** Removes ANSI escapes. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, "")
}

/** Pads a string to a width, measuring by visible length. */
export function padVisible(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleLength(text)))
}

/** Status glyphs used across every command's output. */
export const symbol = {
  success: () => color.green("✓"),
  warning: () => color.yellow("⚠"),
  failure: () => color.red("✗"),
  info: () => color.blue("i"),
  bullet: () => color.gray("·"),
  arrow: () => color.gray("→"),
}
