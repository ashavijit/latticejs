import type { Metadata } from "next"
import { ExamplesPageClient } from "@/components/pages/examples-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Examples",
  description:
    "Runnable reference blueprints: rest-api, multi-tenant saas, event-driven sagas + queues + sockets, and Drizzle/Kysely/Prisma ORMs.",
  path: "/examples",
})

export default function ExamplesPage() {
  return <ExamplesPageClient />
}
