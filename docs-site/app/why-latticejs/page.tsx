import type { Metadata } from "next"
import { WhyLatticePageClient } from "@/components/pages/why-lattice-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "Why LatticeJS · Comparison & Team",
  description:
    "Why LatticeJS lowers applications into an Application Graph IR, how it compares to NestJS/Fastify/Hono, and the team behind it.",
  path: "/why-latticejs",
})

export default function WhyLatticePage() {
  return <WhyLatticePageClient />
}
