import { Reveal } from "@/components/ui/reveal"
import { WindowFrame } from "@/components/ui/window-frame"
import { codeSamples } from "@/lib/landing"
import { renderDoc } from "@/lib/mdx"
import { cn } from "@/lib/utils"

/**
 * Declare on the left, inspect on the right.
 *
 * The samples are highlighted by the same MDX pipeline that renders the documentation, so
 * code on the landing page and code in the docs are literally the same renderer.
 */
export async function CodeShowcase() {
  const rendered = await Promise.all(
    codeSamples.map(async (sample) => ({
      ...sample,
      content: await renderDoc(["```ts", sample.code, "```"].join("\n")),
    })),
  )

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {rendered.map((sample, index) => (
        <Reveal key={sample.title} delay={index * 80} className="min-w-0">
          <WindowFrame title={sample.title} status={sample.status} className="h-full">
            {/*
              Marketing panels wrap instead of scrolling: a horizontal scrollbar parked
              under a code sample on the landing page reads as a defect, and these samples
              are short enough that wrapping costs nothing. Documentation keeps scrolling,
              where preserving exact line structure matters more.
            */}
            <div
              className={cn(
                "prose",
                "[&_pre]:m-0 [&_pre]:rounded-none [&_pre]:border-0",
                "[&_pre]:overflow-x-hidden [&_pre_code]:whitespace-pre-wrap [&_pre_code]:break-words",
              )}
            >
              {sample.content}
            </div>
          </WindowFrame>
        </Reveal>
      ))}
    </div>
  )
}
