# Quickstart

This guide walks through system requirements, installing LatticeJS, configuring TypeScript for native Stage 3 decorators, creating your first modular HTTP service, generating OpenAPI 3.1 + static AOT manifests, and writing an automated test.

## System Requirements

Verify your local toolchain before installing packages:

- **Node.js:** `>= 20.11` (uses `node:async_hooks`, Web Crypto APIs, and `node:test` / Vitest compatibility) or **Bun `>= 1.1`** when running `@latticejs/adapter-bun`.
- **TypeScript:** `>= 5.6.3` with `"moduleResolution": "NodeNext"` and `"experimentalDecorators": false`.
- **Package manager:** `pnpm`, `npm`, or `bun`.

> **Critical TypeScript rule:** Keep `"experimentalDecorators": false` (or omit it in modern `tsconfig.json`). LatticeJS uses standard ECMAScript Stage 3 decorators (`ClassDecoratorContext` / `ClassMethodDecoratorContext`). Enabling legacy experimental decorators produces signature mismatches.

## Option A: Scaffold via `lattice new`

Use `latticejs-cli` to scaffold a ready-to-run project with `lattice.config.ts`, a sample module, controller, DTO contract, and Vitest suite:

```bash
pnpm dlx latticejs-cli new orders-api
cd orders-api
pnpm install
pnpm dev
```

Available flags for `lattice new <directory>`:

- `--functional` — generates plain factory modules (`defineModule`, `defineService`, `routes()`) without decorator syntax.
- `--dry-run` — previews files to create without touching disk.
- `--force` — overwrites an existing target directory cleanly.

## Option B: Manual Setup from Scratch

Create a new directory and install the core packages:

```bash
mkdir notes-service && cd notes-service
npm init -y
npm pkg set type="module"
npm install latticejs-core latticejs-data latticejs-http
npm install -D typescript tsx vitest @types/node latticejs-cli latticejs-devtools
```

Create `tsconfig.json` preserving standard Stage 3 decorator behavior:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src", "tests"]
}
```

## Step 1: Declare Config and DTO Contracts

Create `src/notes.dto.ts` using `dto()` from `latticejs-data` so validation, TypeScript types, and OpenAPI schemas share one definition:

```ts
import { dto, type Infer, string, uuid } from "latticejs-data"

export const CreateNoteDto = dto(
  {
    title: string().trim().min(2).max(120),
    body: string().min(1),
  },
  { name: "CreateNote" },
)

export const NoteParamsDto = dto({ id: uuid() }, { name: "NoteParams" })

export const NoteDto = dto(
  {
    id: uuid(),
    title: string(),
    body: string(),
    createdAt: string(),
  },
  { name: "Note" },
)

export type Note = Infer<typeof NoteDto>
```

## Step 2: Implement Service and Controller

Create `src/notes.service.ts` and `src/notes.controller.ts`. Declare constructor dependencies explicitly on `static deps` so zero reflection metadata is needed:

```ts
// src/notes.service.ts
import { Injectable } from "latticejs-core"
import type { Note } from "./notes.dto.js"

@Injectable()
export class NotesService {
  readonly #store = new Map<string, Note>()

  create(input: { title: string; body: string }): Note {
    const note: Note = {
      id: crypto.randomUUID(),
      title: input.title,
      body: input.body,
      createdAt: new Date().toISOString(),
    }
    this.#store.set(note.id, note)
    return note
  }

  list(): Note[] {
    return [...this.#store.values()]
  }

  findById(id: string): Note | undefined {
    return this.#store.get(id)
  }
}
```

```ts
// src/notes.controller.ts
import { array } from "latticejs-data"
import { Contract, type ContractContext, Controller, Get, NotFound, Post } from "latticejs-http"
import { CreateNoteDto, NoteDto, NoteParamsDto } from "./notes.dto.js"
import { NotesService } from "./notes.service.js"

@Controller("/notes")
export class NotesController {
  static deps = [NotesService]

  constructor(private readonly notes: NotesService) {}

  @Get()
  @Contract({ response: array(NoteDto) })
  list() {
    return this.notes.list()
  }

  @Post()
  @Contract({ body: CreateNoteDto, response: NoteDto })
  create(ctx: ContractContext<{ body: typeof CreateNoteDto }>) {
    return this.notes.create(ctx.request.body)
  }

  @Get("/:id")
  @Contract({ params: NoteParamsDto, response: NoteDto })
  findOne(ctx: ContractContext<{ params: typeof NoteParamsDto }>) {
    const note = this.notes.findById(ctx.request.params.id)
    if (note === undefined) throw new NotFound("Note not found")
    return note
  }
}
```

## Step 3: Wire Root Module, CLI Config & Server Boot

Create `src/app.module.ts`, `src/main.ts`, and `lattice.config.ts`:

```ts
// src/app.module.ts
import { Module } from "latticejs-core"
import { HttpModule } from "latticejs-http"
import { NotesController } from "./notes.controller.js"
import { NotesService } from "./notes.service.js"

@Module({
  name: "notes",
  providers: [NotesService],
  controllers: [NotesController],
})
export class NotesModule {}

@Module({
  name: "app",
  imports: [
    HttpModule.forRoot({
      port: 3000,
      security: {},
      openapi: { path: "/openapi.json", info: { title: "Notes API", version: "0.1.0" } },
    }),
    NotesModule,
  ],
})
export class AppModule {}
```

```ts
// src/main.ts
import { Application } from "latticejs-core"
import { AppModule } from "./app.module.js"

const app = await Application.create(AppModule, { name: "notes-api", pretty: true })
const addresses = await app.listen(Number(process.env["PORT"] ?? 3000))
console.log("Listening at", addresses[0]?.url)
```

```ts
// lattice.config.ts
import { defineLatticeConfig } from "latticejs-cli"

export default defineLatticeConfig({
  entry: "src/main.ts",
  root: () => import("./src/app.module.js").then((m) => m.AppModule),
  watch: ["src"],
})
```

Start the server and inspect routes or build static AOT manifests:

```bash
npx tsx src/main.ts
# In another shell:
curl -s http://localhost:3000/notes
npx tsx node_modules/.bin/lattice routes
npx tsx node_modules/.bin/lattice build --static
```

## Step 4: Verify with `createTestServer`

Create `tests/notes.test.ts` and run `npx vitest run`:

```ts
import { createTestServer } from "latticejs-http"
import { afterEach, describe, expect, it } from "vitest"
import { AppModule } from "../src/app.module.js"

let closeFn: (() => Promise<void>) | undefined
afterEach(async () => {
  await closeFn?.()
  closeFn = undefined
})

describe("Notes API", () => {
  it("validates DTO contracts and rejects invalid payloads with 422", async () => {
    const server = await createTestServer(AppModule)
    closeFn = () => server.close()

    const bad = await server.fetch("/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "x", body: "" }),
    })
    expect(bad.status).toBe(422)

    const ok = await server.fetch("/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "  Launch Plan  ", body: "Ship v0.1.0" }),
    })
    expect(ok.status).toBe(201)
    const created = (await ok.json()) as { id: string; title: string }
    expect(created.title).toBe("Launch Plan")
  })
})
```

## Related Reading

- [Project Structure](/docs/getting-started/project-structure) — How modules, exports, and workspace boundaries stay clean at scale.
- [Modules & Dependency Injection](/docs/concepts/modules-and-di) — Deep dive into scopes, custom tokens, and visibility rules.
- [API Reference: `latticejs-http`](/docs/packages/http) — Complete reference for `@Controller`, `@Contract`, middleware stages, and errors.
