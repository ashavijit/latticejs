import type { Metadata } from "next"
import { ArchitecturePageClient } from "@/components/pages/architecture-client"

export const metadata: Metadata = {
  title: "Architecture",
  description:
    "Interactive Application Graph IR, strict downward DAG, HTTP pipeline stages, and dual authoring diff.",
}

export default function ArchitecturePage() {
  return <ArchitecturePageClient />
}
