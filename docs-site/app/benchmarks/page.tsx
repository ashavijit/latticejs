import type { Metadata } from "next"
import { BenchmarksPageClient } from "@/components/pages/benchmarks-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Benchmarks",
  description:
    "Measured CI performance against raw node:http — 27.6ms cold start, 14% reference HTTP overhead, and B1–B9 budgets.",
  path: "/benchmarks",
})

export default function BenchmarksPage() {
  return <BenchmarksPageClient />
}
