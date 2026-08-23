/** HTTP methods the router registers handlers for. */
export const HttpMethod = {
  GET: "GET",
  POST: "POST",
  PUT: "PUT",
  PATCH: "PATCH",
  DELETE: "DELETE",
  HEAD: "HEAD",
  OPTIONS: "OPTIONS",
} as const

export type HttpMethod = (typeof HttpMethod)[keyof typeof HttpMethod]

/** Methods that carry a request body worth parsing. */
export const BODY_METHODS: ReadonlySet<string> = new Set([
  HttpMethod.POST,
  HttpMethod.PUT,
  HttpMethod.PATCH,
  HttpMethod.DELETE,
])

/** Methods whose responses must not include a body. */
export const BODYLESS_RESPONSE_METHODS: ReadonlySet<string> = new Set([HttpMethod.HEAD])

/** Reports whether a string names a method the router understands. */
export function isHttpMethod(value: string): value is HttpMethod {
  return value.toUpperCase() in HttpMethod
}
