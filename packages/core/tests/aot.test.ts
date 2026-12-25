import {
  Application,
  bootAot,
  computeGraphChecksum,
  defineModule,
  defineService,
  LatticeError,
  LatticeErrorCode,
  verifyAotManifest,
} from "@latticejs/core"
import { describe, expect, it } from "vitest"

describe("AOT runtime", () => {
  const Repo = defineService({
    name: "Repo",
    factory: () => ({ find: () => ["ok"] }),
  })
  const Svc = defineService({
    name: "Svc",
    inject: [Repo],
    factory: (repo) => ({ run: () => repo.find() }),
  })
  const AppModule = defineModule({
    name: "app",
    providers: [Repo, Svc],
  })

  it("boots from a matching AOT manifest and resolves providers", async () => {
    const { graph } = await Application.inspect(AppModule)
    const checksum = computeGraphChecksum(graph)

    const manifest = {
      schemaVersion: 1 as const,
      checksum,
      root: graph.root,
      order: ["provider:app/Repo", "provider:app/Svc"],
      providers: {
        "provider:app/Repo": {
          id: "provider:app/Repo",
          name: "Repo",
          module: "module:app",
          scope: "singleton" as const,
          kind: "factory" as const,
          dependencies: [],
          exported: false,
        },
        "provider:app/Svc": {
          id: "provider:app/Svc",
          name: "Svc",
          module: "module:app",
          scope: "singleton" as const,
          kind: "factory" as const,
          dependencies: ["provider:app/Repo"],
          exported: false,
        },
      },
    }

    const app = await bootAot(AppModule, manifest, { silent: true, shutdownHooks: false })
    const svc = await app.resolve(Svc)
    expect(svc.run()).toEqual(["ok"])
    await app.close()
  })

  it("throws LATTICE_AOT_STALE_ARTIFACT when the manifest checksum mismatches", async () => {
    const { graph } = await Application.inspect(AppModule)
    const stale = {
      schemaVersion: 1 as const,
      checksum: "sha256:0000",
      root: graph.root,
      order: [],
      providers: {},
    }

    expect(() => verifyAotManifest(graph, stale)).toThrow(LatticeError)
    await expect(
      bootAot(AppModule, stale, { silent: true, shutdownHooks: false }),
    ).rejects.toMatchObject({ code: LatticeErrorCode.AOT_STALE_ARTIFACT })
  })
})
