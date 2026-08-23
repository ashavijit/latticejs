import type { ModuleRef } from "../module/types.js"
import { Application, type ApplicationOptions } from "./application.js"

/**
 * Boots an application the way tests want one: silent, no signal handlers, and with
 * provider overrides applied.
 *
 * @example
 * ```ts
 * const app = await createTestApp(AppModule, {
 *   overrides: [{ provide: PAYMENTS, useValue: fakePayments }],
 * })
 * const service = await app.resolve(CheckoutService)
 * await app.close()
 * ```
 */
export function createTestApp(
  root: ModuleRef,
  options: ApplicationOptions = {},
): Promise<Application> {
  return Application.create(root, {
    silent: true,
    shutdownHooks: false,
    ...options,
  })
}
