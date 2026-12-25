import type { Metadata } from "next"
import { ComponentsShowcaseClient } from "@/components/pages/showcase-client"

export const metadata: Metadata = {
  title: "UI & Devtools Component System",
  description:
    "Emerald green design system uniting designs.here primitives, blocks, and backgrounds with starc007/ui-components charts, motion, and agent UI.",
}

export default function ComponentsPage() {
  return <ComponentsShowcaseClient />
}
