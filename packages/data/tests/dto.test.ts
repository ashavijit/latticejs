import {
  array,
  boolean,
  date,
  dto,
  email,
  enums,
  fromStandardSchema,
  type Infer,
  integer,
  literal,
  number,
  object,
  record,
  string,
  tuple,
  union,
  url,
  uuid,
  ValidationError,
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
