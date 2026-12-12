import {
  array,
  boolean,
  coerce,
  date,
  dto,
  email,
  enums,
  fromStandardSchema,
  type Infer,
  integer,
  isStandardSchema,
  lazy,
  literal,
  number,
  object,
  record,
  type Schema,
  string,
  tuple,
  union,
  unknown,
  url,
  uuid,
  ValidationError,
  withNull,
} from "@latticejs/data"
import { describe, expect, expectTypeOf, it } from "vitest"

describe("primitives", () => {
  it("validates strings with chained constraints", () => {
    const name = string().min(2).max(5)

    expect(name.parse("abc")).toBe("abc")
    expect(name.safeParse("a").success).toBe(false)
    expect(name.safeParse("abcdef").success).toBe(false)
    expect(name.safeParse(42).success).toBe(false)
  })

  it("trims before checking length, and keeps the trimmed value", () => {
    const trimmed = string().trim().min(1)

    expect(trimmed.parse("  hello  ")).toBe("hello")
    expect(trimmed.safeParse("   ").success).toBe(false)
  })

  it("normalises email to lower case", () => {
    expect(email().parse("  Avijit@Example.COM ")).toBe("avijit@example.com")
    expect(email().safeParse("not-an-email").success).toBe(false)
    expect(email().safeParse("a@b").success).toBe(false)
  })

  it("validates uuid and url", () => {
    expect(uuid().safeParse("3f2504e0-4f89-41d3-9a0c-0305e82c3301").success).toBe(true)
    expect(uuid().safeParse("nope").success).toBe(false)
    expect(url().safeParse("https://example.com/x").success).toBe(true)
    expect(url().safeParse("example.com").success).toBe(false)
  })

  it("rejects NaN and Infinity as numbers", () => {
    expect(number().safeParse(Number.NaN).success).toBe(false)
    expect(number().safeParse(Number.POSITIVE_INFINITY).success).toBe(false)
    expect(number().parse(1.5)).toBe(1.5)
  })

  it("enforces integer, range and multiple constraints", () => {
    expect(integer().safeParse(1.5).success).toBe(false)
    expect(number().min(1).max(10).safeParse(11).success).toBe(false)
    expect(number().positive().safeParse(0).success).toBe(false)
    expect(number().nonnegative().safeParse(0).success).toBe(true)
    expect(number().multipleOf(0.5).safeParse(1.25).success).toBe(false)
    expect(number().multipleOf(0.5).safeParse(1.5).success).toBe(true)
  })

  it("accepts a Date or an ISO string and always yields a Date", () => {
    const iso = "2026-08-22T10:30:00.000Z"

    expect(date().parse(iso)).toBeInstanceOf(Date)
    expect(date().parse(new Date(iso)).toISOString()).toBe(iso)
    expect(date().serialize(new Date(iso))).toBe(iso)
    expect(date().safeParse("22/08/2026").success).toBe(false)
    expect(date().safeParse(new Date("nonsense")).success).toBe(false)
  })

  it("validates literals and enums", () => {
    expect(literal("admin").safeParse("admin").success).toBe(true)
    expect(literal("admin").safeParse("user").success).toBe(false)
    expect(enums(["draft", "live"]).safeParse("live").success).toBe(true)
    expect(enums(["draft", "live"]).safeParse("archived").success).toBe(false)
    expect(boolean().safeParse("true").success).toBe(false)
  })
})

describe("objects", () => {
  const User = object({
    id: uuid(),
    name: string().min(1),
    age: integer().min(0).optional(),
    role: enums(["admin", "user"]).default("user"),
  })

  const valid = { id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", name: "Avijit" }

  it("applies defaults and keeps optional keys absent", () => {
    const parsed = User.parse(valid)

    expect(parsed.role).toBe("user")
    expect("age" in parsed).toBe(false)
  })

  it("drops undeclared keys by default", () => {
    const parsed = User.parse({ ...valid, isAdmin: true })
    expect("isAdmin" in parsed).toBe(false)
  })

  it("rejects undeclared keys when strict", () => {
    const result = User.strict().safeParse({ ...valid, isAdmin: true })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.issues[0]?.code).toBe("unknown_key")
      expect(result.issues[0]?.path).toBe("isAdmin")
    }
  })

  it("keeps undeclared keys when passthrough", () => {
    const parsed = User.passthrough().parse({ ...valid, extra: 1 }) as Record<string, unknown>
    expect(parsed.extra).toBe(1)
  })

  it("never copies a prototype-polluting key", () => {
    const parsed = User.passthrough().parse(
      JSON.parse(`{"id":"${valid.id}","name":"x","__proto__":{"polluted":true}}`),
    ) as Record<string, unknown>

    expect(Object.hasOwn(parsed, "__proto__")).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("composes with extend, pick, omit and partial", () => {
    expect(User.extend({ email: email() }).safeParse(valid).success).toBe(false)
    expect(User.pick("name").parse({ name: "x" })).toEqual({ name: "x" })
    expect("id" in User.omit("id").shape).toBe(false)
    expect(User.partial().safeParse({}).success).toBe(true)
  })

  it("reports every problem in one pass, with paths", () => {
    const result = object({
      profile: object({ name: string().min(2), age: integer() }),
      tags: array(string()),
    }).safeParse({ profile: { name: "a", age: 1.5 }, tags: ["ok", 7] })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.issues.map((issue) => issue.path)).toEqual([
        "profile.name",
        "profile.age",
        "tags[1]",
      ])
    }
  })
})

describe("collections", () => {
  it("validates arrays with constraints", () => {
    expect(array(string()).nonempty().safeParse([]).success).toBe(false)
    expect(array(number()).max(2).safeParse([1, 2, 3]).success).toBe(false)
    expect(array(string()).unique().safeParse(["a", "a"]).success).toBe(false)
    expect(array(string()).unique().parse(["a", "b"])).toEqual(["a", "b"])
  })

  it("validates records and tuples", () => {
    expect(record(number()).parse({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 })
    expect(record(number()).safeParse({ a: "x" }).success).toBe(false)
    expect(tuple([string(), number()]).parse(["a", 1])).toEqual(["a", 1])
    expect(tuple([string(), number()]).safeParse(["a"]).success).toBe(false)
  })

  it("picks the closest branch of a union for its error message", () => {
    const Shape = union([
      object({ kind: literal("circle"), radius: number() }),
      object({ kind: literal("square"), side: number() }),
    ])

    expect(Shape.parse({ kind: "circle", radius: 2 })).toEqual({ kind: "circle", radius: 2 })
    expect(Shape.safeParse({ kind: "triangle" }).success).toBe(false)
  })
})

describe("modifiers", () => {
  it("distinguishes optional from nullable", () => {
    expect(string().optional().parse(undefined)).toBeUndefined()
    expect(string().optional().safeParse(null).success).toBe(false)
    expect(string().nullable().parse(null)).toBeNull()
    expect(string().nullable().safeParse(undefined).success).toBe(false)
  })

  it("applies defaults only when the value is absent", () => {
    expect(number().default(7).parse(undefined)).toBe(7)
    expect(number().default(7).parse(0)).toBe(0)
    expect(
      number()
        .default(() => 9)
        .parse(undefined),
    ).toBe(9)
  })

  it("runs refinements after the base check", () => {
    const even = integer().refine((value) => value % 2 === 0, "Must be even.")

    expect(even.parse(4)).toBe(4)
    const result = even.safeParse(3)
    expect(result.success).toBe(false)
    if (!result.success) expect(result.issues[0]?.message).toBe("Must be even.")
    expect(even.safeParse("x").success).toBe(false)
  })

  it("transforms the validated value", () => {
    expect(
      string()
        .transform((value) => value.length)
        .parse("abcd"),
    ).toBe(4)
  })
})

describe("errors", () => {
  it("throws ValidationError carrying every issue", () => {
    const User = dto({ name: string().min(2), email: email() }, { name: "User" })

    try {
      User.parse({ name: "a", email: "nope" })
      expect.unreachable("parse should have thrown")
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError)
      const failure = error as ValidationError
      expect(failure.status).toBe(422)
      expect(failure.code).toBe("VALIDATION_FAILED")
      expect(failure.issues).toHaveLength(2)
      expect(failure.byPath()).toEqual({
        name: ["Must be at least 2 characters."],
        email: ["Must be a valid email."],
      })
    }
  })

  it("serializes to the framework wire shape", () => {
    const failure = new ValidationError([
      { path: "name", code: "too_small", message: "Must be at least 2 characters." },
    ])

    expect(failure.toJSON("req_1")).toEqual({
      error: {
        code: "VALIDATION_FAILED",
        message: "Validation failed",
        requestId: "req_1",
        details: {
          issues: [{ path: "name", code: "too_small", message: "Must be at least 2 characters." }],
        },
      },
    })
  })
})

describe("schema generation", () => {
  const User = dto(
    {
      id: uuid(),
      name: string().min(2).describe("Display name"),
      age: integer().min(0).optional(),
      role: enums(["admin", "user"]).default("user"),
      tags: array(string()).max(5),
      website: url().nullable(),
    },
    { name: "User", description: "A person with an account" },
  )

  it("emits JSON Schema 2020-12", () => {
    const schema = User.jsonSchema()

    expect(schema.type).toBe("object")
    expect(schema.properties?.id).toMatchObject({ type: "string", format: "uuid" })
    expect(schema.properties?.id?.pattern).toBeTypeOf("string")
    expect(schema.properties?.name).toEqual({
      type: "string",
      minLength: 2,
      description: "Display name",
    })
    expect(schema.properties?.tags).toEqual({
      type: "array",
      items: { type: "string" },
      maxItems: 5,
    })
    expect(schema.required).toContain("id")
    expect(schema.required).not.toContain("age")
    expect(schema.additionalProperties).toBe(false)
  })

  it("keeps a transformed optional field out of the required list", () => {
    const Shape = object({
      plain: string(),
      derived: string()
        .optional()
        .transform((value) => value ?? "default"),
    })

    expect(Shape.jsonSchema().required).toEqual(["plain"])
    expect(Shape.parse({ plain: "x" })).toEqual({ plain: "x", derived: "default" })
  })

  it("expresses nullability as a type union, not the 3.0 keyword", () => {
    const website = User.jsonSchema().properties?.website

    expect(website?.type).toEqual(["string", "null"])
    expect(website).not.toHaveProperty("nullable")
  })

  it("titles the OpenAPI fragment with the contract name", () => {
    expect(User.openapi().title).toBe("User")
    expect(User.openapi().description).toBe("A person with an account")
  })
})

describe("Standard Schema interop", () => {
  const zodish = {
    "~standard": {
      version: 1 as const,
      vendor: "zodish",
      validate: (value: unknown) =>
        typeof value === "string" && value.length > 1
          ? { value }
          : { issues: [{ message: "Must be a string of length > 1", path: ["name"] }] },
    },
  }

  it("accepts a third-party validator", () => {
    const wrapped = fromStandardSchema<string>(zodish)

    expect(wrapped.parse("hello")).toBe("hello")
    const result = wrapped.safeParse("a")
    expect(result.success).toBe(false)
    if (!result.success) expect(result.issues[0]?.path).toBe("name")
  })

  it("refuses an async validator instead of silently skipping validation", () => {
    const asyncSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "async-thing",
        validate: async (value: unknown) => ({ value }),
      },
    }

    expect(() => fromStandardSchema(asyncSchema).safeParse("x")).toThrowError(
      /validates asynchronously/,
    )
  })
})

describe("static types", () => {
  it("infers required, optional and defaulted fields correctly", () => {
    const User = dto({
      id: uuid(),
      name: string(),
      age: integer().optional(),
      role: enums(["admin", "user"]).default("user"),
      tags: array(string()),
      meta: record(string()).nullable(),
    })

    type User = Infer<typeof User>

    expectTypeOf<User["id"]>().toEqualTypeOf<string>()
    expectTypeOf<User["age"]>().toEqualTypeOf<number | undefined>()
    expectTypeOf<User["role"]>().toEqualTypeOf<"admin" | "user">()
    expectTypeOf<User["tags"]>().toEqualTypeOf<readonly string[]>()
    expectTypeOf<User["meta"]>().toEqualTypeOf<Readonly<Record<string, string>> | null>()
  })

  it("infers nested and transformed shapes", () => {
    const Order = dto({
      id: uuid(),
      customer: object({ name: string(), email: email() }),
      total: number().transform((value) => Math.round(value * 100)),
      status: union([literal("open"), literal("closed")]),
      placedAt: date(),
    })

    type Order = Infer<typeof Order>

    expectTypeOf<Order["customer"]>().toEqualTypeOf<{ name: string; email: string }>()
    expectTypeOf<Order["total"]>().toEqualTypeOf<number>()
    expectTypeOf<Order["status"]>().toEqualTypeOf<"open" | "closed">()
    expectTypeOf<Order["placedAt"]>().toEqualTypeOf<Date>()
  })
})

describe("dto regressions & improvements", () => {
  it("rejects prototype keys in strict object mode with UNKNOWN_KEY", () => {
    const Strict = object({ name: string() }).strict()
    const payload = JSON.parse('{"name":"ok","__proto__":{"polluted":true}}')
    const result = Strict.safeParse(payload)

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ path: "__proto__", code: "unknown_key" }),
      )
    }
  })

  it("filters prototype keys in passthrough serialize()", () => {
    const Pass = object({ name: string() }).passthrough()
    const input = Object.assign(
      { name: "ok", extra: 1 },
      JSON.parse('{"__proto__":{"polluted":true}}'),
    )
    const serialized = Pass.serialize(input) as Record<string, unknown>

    expect(serialized.name).toBe("ok")
    expect(serialized.extra).toBe(1)
    expect(Object.hasOwn(serialized, "__proto__")).toBe(false)
  })

  it("checks Object.hasOwn in pick() and rejects non-plain objects in object()/record()", () => {
    const Base = object({ a: string() })
    const picked = Base.pick("toString" as never)
    expect(Object.keys(picked.shape)).toEqual([])

    for (const nonPlain of [new Date(), /abc/, new Map(), new Set(), new Error("boom")]) {
      expect(Base.safeParse(nonPlain).success).toBe(false)
      expect(record(unknown()).safeParse(nonPlain).success).toBe(false)
    }
  })

  it("handles BigInt and circular references safely in array().unique() and literal()", () => {
    expect(array(unknown()).unique().safeParse([1n, 2n]).success).toBe(true)
    expect(array(unknown()).unique().safeParse([1n, 1n]).success).toBe(false)

    const a: Record<string, unknown> = {}
    a.self = a
    const b: Record<string, unknown> = {}
    b.self = b
    expect(array(unknown()).unique().safeParse([a, b]).success).toBe(true)
    expect(array(unknown()).unique().safeParse([a, a]).success).toBe(false)

    expect(literal("ok").safeParse(1n).success).toBe(false)
    expect(literal("ok").safeParse(a).success).toBe(false)
  })

  it("preserves inner .default() behavior in object().partial()", () => {
    const Config = object({
      host: string(),
      port: integer().default(3000),
    }).partial()

    expect(Config.parse({})).toEqual({ port: 3000 })
  })

  it("supports recursive schemas with lazy()", () => {
    interface Node {
      value: string
      children: readonly Node[]
    }
    const Tree: Schema<Node> = lazy(() =>
      object({
        value: string(),
        children: array(Tree),
      }),
    )

    const valid = { value: "root", children: [{ value: "leaf", children: [] }] }
    expect(Tree.parse(valid)).toEqual(valid)
    expect(
      Tree.safeParse({ value: "root", children: [{ value: 123, children: [] }] }).success,
    ).toBe(false)
    expect(Tree.jsonSchema().type).toBe("object")
  })

  it("handles Object.prototype keys in ValidationError.byPath()", () => {
    const err = new ValidationError([
      { path: "toString", code: "invalid_type", message: "bad toString" },
      { path: "constructor", code: "invalid_type", message: "bad constructor" },
    ])
    const grouped = err.byPath()
    expect(grouped.toString).toEqual(["bad toString"])
    expect(grouped.constructor).toEqual(["bad constructor"])
  })

  it("preserves StringSchema methods on url(), resets /g regex lastIndex, and validates numbers/dates", () => {
    const SecureUrl = url()
      .min(10)
      .pattern(/^https:\/\//)
    expect(SecureUrl.safeParse("https://example.com").success).toBe(true)
    expect(SecureUrl.safeParse("http://example.com").success).toBe(false)
    expect(SecureUrl.safeParse("https://a").success).toBe(false)

    const GlobalPat = string().pattern(/abc/g)
    expect(GlobalPat.safeParse("abc").success).toBe(true)
    expect(GlobalPat.safeParse("abc").success).toBe(true)

    expect(number().multipleOf(0.1).parse(1.2)).toBe(1.2)
    expect(() => number().multipleOf(0)).toThrowError(RangeError)
    expect(() => number().multipleOf(-1)).toThrowError(RangeError)
    expect(integer().safeParse(Number.MAX_SAFE_INTEGER + 1).success).toBe(false)

    const nanResult = number().safeParse(Number.NaN)
    expect(nanResult.success).toBe(false)
    if (!nanResult.success) expect(nanResult.issues[0]?.received).toBe("NaN")

    expect(date().safeParse("2026-02-31").success).toBe(false)
    expect(date().safeParse("2026-02-29").success).toBe(false)
    expect(date().safeParse("2024-02-29").success).toBe(true)
    expect(date().safeParse("2026-02-28T23:30:00-05:00").success).toBe(true)
  })

  it("provides coerce helpers for number, boolean and date", () => {
    expect(coerce.number().int().min(1).parse("42")).toBe(42)
    expect(coerce.number().safeParse("").success).toBe(false)
    expect(coerce.boolean().parse("true")).toBe(true)
    expect(coerce.boolean().parse("0")).toBe(false)
    expect(coerce.boolean().safeParse("maybe").success).toBe(false)
    expect(coerce.date().parse(1_700_000_000_000)).toBeInstanceOf(Date)
    expect(coerce.date().safeParse("2026-02-31").success).toBe(false)
  })

  it("preserves isOptional on nullable(), clones mutable defaults, and implements Standard Schema v1", () => {
    const OptNull = string().optional().nullable()
    expect(OptNull.isOptional).toBe(true)
    expect(object({ note: OptNull }).jsonSchema().required).toBeUndefined()

    const WithDefault = array(string()).default(["a"])
    const first = WithDefault.parse(undefined) as string[]
    first.push("mutated")
    expect(WithDefault.parse(undefined)).toEqual(["a"])

    const Contract = dto({ name: string().min(2) }, { name: "Contract", description: "Doc" })
    expect(Contract.description).toBe("Doc")
    expect(Contract.optional().description).toBe("Doc")
    expect(Contract.nullable().description).toBe("Doc")

    expect(isStandardSchema(Contract)).toBe(true)
    const ok = Contract["~standard"].validate({ name: "Ada" })
    expect("value" in ok && ok.value).toEqual({ name: "Ada" })
    const bad = Contract["~standard"].validate({ name: "a" })
    expect("issues" in bad && bad.issues[0]?.path).toEqual(["name"])
  })

  it("fixes withNull() for enum/repeated calls and Standard Schema function/nested edge cases", () => {
    const enumNull = withNull(enums(["a", "b"]).jsonSchema())
    expect(enumNull.enum).toEqual(["a", "b", null])
    expect(enumNull.type).toEqual(["string", "null"])
    expect(withNull(enumNull)).toEqual(enumNull)

    const unionNull = withNull(union([string(), number()]).jsonSchema())
    expect(withNull(unionNull).anyOf).toHaveLength(3)

    const arkLike = Object.assign(() => undefined, {
      "~standard": {
        version: 1 as const,
        vendor: "arktype",
        validate: (value: unknown) =>
          value === "ok" ? { value } : { issues: [{ message: "bad", path: [] }] },
      },
    })
    expect(isStandardSchema(arkLike)).toBe(true)
    const nested = object({ field: fromStandardSchema<string>(arkLike) }).safeParse({ field: "no" })
    expect(nested.success).toBe(false)
    if (!nested.success) expect(nested.issues[0]?.path).toBe("field")

    const emptyIssues = {
      "~standard": {
        version: 1 as const,
        vendor: "custom",
        validate: () => ({ issues: [] }),
      },
    }
    expect(fromStandardSchema(emptyIssues).safeParse("x").success).toBe(false)

    // biome-ignore lint/suspicious/noThenProperty: intentionally testing custom thenable rejection.
    const thenableResult = Object.defineProperty({}, "then", {
      value(resolve: (value: unknown) => void) {
        resolve({ value: "ok" })
      },
    })
    const thenableSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "thenable",
        validate: () => thenableResult,
      },
    }
    expect(() => fromStandardSchema(thenableSchema as never).safeParse("x")).toThrowError(
      /validates asynchronously/,
    )
  })
})
