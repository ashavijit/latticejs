import {
  BookOpen,
  Boxes,
  FileCode2,
  GitBranch,
  type LucideIcon,
  Network,
  Plug,
  Radio,
  Rocket,
  Route,
  ScrollText,
  Stethoscope,
  Terminal,
} from "lucide-react"

/**
 * The one place a documentation section or package is associated with an icon.
 *
 * Keyed by route slug, so adding a package to `docs/packages/` picks up an icon here and
 * nowhere else; anything unmapped falls back rather than breaking the page.
 */
const ICONS: Record<string, LucideIcon> = {
  core: Boxes,
  http: Route,
  data: Network,
  events: Radio,
  cli: Terminal,
  devtools: Stethoscope,
  adapters: Plug,
  quickstart: Rocket,
  examples: BookOpen,
  packages: Boxes,
  guides: ScrollText,
  plan: GitBranch,
  adr: FileCode2,
  reference: FileCode2,
}

export function iconFor(slug: string, fallback: LucideIcon = FileCode2): LucideIcon {
  return ICONS[slug] ?? fallback
}
