import type { Metadata } from "next"
import { ArchitecturePageClient } from "@/components/pages/architecture-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Architecture",
  description:
    "Interactive Application Graph IR, strict downward DAG, HTTP pipeline stages, and dual authoring diff.",
  path: "/architecture",
})

export default function ArchitecturePage() {
  return <ArchitecturePageClient />
}
