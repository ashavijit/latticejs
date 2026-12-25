import type { Metadata } from "next"
import { ComponentsShowcaseClient } from "@/components/pages/showcase-client"
import { pageMetadata } from "@/lib/seo"

export const metadata: Metadata = pageMetadata({
  title: "UI & Devtools Component System",
  description:
    "Emerald green design system uniting designs.here primitives, blocks, and backgrounds with starc007/ui-components charts, motion, and agent UI.",
  path: "/components",
})

export default function ComponentsPage() {
  return <ComponentsShowcaseClient />
}
