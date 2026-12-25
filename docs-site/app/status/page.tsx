import type { Metadata } from "next"
import { StatusPageClient } from "@/components/pages/status-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Status",
  description:
    "Live package versions (0.1.0), official adapters, 40 CI test suites, and roadmap progress.",
  path: "/status",
})

export default function StatusPage() {
  return <StatusPageClient />
}
