import type { Metadata } from "next"
import { ExamplesPageClient } from "@/components/pages/examples-client"

export const metadata: Metadata = {
  title: "Examples",
  description:
    "Runnable reference blueprints: rest-api, multi-tenant saas, event-driven sagas + queues + sockets, and Drizzle/Kysely/Prisma ORMs.",
}

export default function ExamplesPage() {
  return <ExamplesPageClient />
}
