const TEXT: Readonly<Record<number, string>> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  304: "Not Modified",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Payload Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
}

/** Reason phrase for a status code, or `"Unknown"` for one we do not name. */
export function statusText(code: number): string {
  return TEXT[code] ?? "Unknown"
}

/** Reports whether a status code forbids a response body. */
export function isBodyless(code: number): boolean {
  return code === 204 || code === 205 || code === 304 || (code >= 100 && code < 200)
}

/** The status a successful handler gets when it does not set one. */
export function defaultSuccessStatus(method: string, body: unknown): number {
  if (body === undefined || body === null) return 204
  return method === "POST" ? 201 : 200
}
