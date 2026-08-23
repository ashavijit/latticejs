import {
  type Application,
  type ApplicationOptions,
  createTestApp,
  type ModuleRef,
} from "@latticejs/core"

export interface TestServer {
  readonly app: Application
  readonly url: string
  /** `fetch` bound to the server: `server.fetch("/users")`. */
  fetch(path: string, init?: RequestInit): Promise<Response>
  close(): Promise<void>
}

/**
 * Boots an application on an ephemeral port and hands back a bound `fetch`.
 *
 * The whole stack is real — router, pipeline, adapter, sockets — because an HTTP test that
 * bypasses the transport quietly stops testing serialization, status codes and headers.
 *
 * @example
 * ```ts
 * const server = await createTestServer(AppModule, {
 *   overrides: [{ provide: MAILER, useValue: fakeMailer }],
 * })
 * const response = await server.fetch("/users", { method: "POST", body })
 * await server.close()
 * ```
 */
export async function createTestServer(
  root: ModuleRef,
  options: ApplicationOptions = {},
): Promise<TestServer> {
  const app = await createTestApp(root, options)
  const [address] = await app.listen(0, "127.0.0.1")
  const url = (address as { url: string }).url

  return {
    app,
    url,
    fetch: (path, init) => fetch(`${url}${path}`, init),
    close: () => app.close(),
  }
}
