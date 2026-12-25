import type { Metadata } from "next"
import { StatusPageClient } from "@/components/pages/status-client"

export const metadata: Metadata = {
  title: "Status",
  description:
    "Live package versions (0.1.0), official adapters, 40 CI test suites, and roadmap progress.",
}

export default function StatusPage() {
  return <StatusPageClient />
}
