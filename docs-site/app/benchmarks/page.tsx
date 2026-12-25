import type { Metadata } from "next"
import { BenchmarksPageClient } from "@/components/pages/benchmarks-client"

export const metadata: Metadata = {
  title: "Benchmarks",
  description:
    "Measured CI performance against raw node:http — 27.6ms cold start, 14% reference HTTP overhead, and B1–B9 budgets.",
}

export default function BenchmarksPage() {
  return <BenchmarksPageClient />
}
