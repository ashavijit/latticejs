import { Button } from "@/components/ui/button"
import { Eyebrow } from "@/components/ui/mono"

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-[1200px] flex-col items-start gap-6 px-6 py-32">
      <Eyebrow pulse>404 · Not found</Eyebrow>
      <h1 className="text-heading-lg font-normal tracking-[-1.1px] text-ink">
        That page is not in the graph.
      </h1>
      <p className="max-w-md text-body text-ink-muted">
        The route resolved, but nothing is bound to it. Start from the documentation index.
      </p>
      <Button href="/docs" variant="light">
        Browse the docs
      </Button>
    </div>
  )
}
