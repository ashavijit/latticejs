"use client"

import { useEffect, useId, useRef, useState } from "react"

/**
 * Renders a ```mermaid fence as a diagram.
 *
 * Mermaid is large and only a handful of pages use it, so it is imported dynamically on
 * mount — pages without a diagram never download it. The theme is derived from the site's
 * own tokens and re-rendered when the theme attribute changes, so a diagram is never left
 * in the palette of the mode you just left.
 */
export function Mermaid({ chart }: { chart: string }) {
  const id = useId().replace(/:/g, "")
  const container = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | undefined>()

  useEffect(() => {
    let cancelled = false

    const render = async (): Promise<void> => {
      const styles = getComputedStyle(document.documentElement)
      const token = (name: string): string => styles.getPropertyValue(name).trim()

      const { default: mermaid } = await import("mermaid")

      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        fontFamily: token("--font-mono") || "monospace",
        theme: "base",
        themeVariables: {
          background: token("--well"),
          primaryColor: token("--raised"),
          primaryTextColor: token("--ink"),
          primaryBorderColor: token("--line-strong"),
          secondaryColor: token("--raised"),
          tertiaryColor: token("--canvas"),
          lineColor: token("--line-strong"),
          textColor: token("--ink-subtle"),
          mainBkg: token("--raised"),
          nodeBorder: token("--line-strong"),
          clusterBkg: token("--canvas"),
          clusterBorder: token("--line"),
          titleColor: token("--ink"),
          edgeLabelBackground: token("--canvas"),
          fontSize: "13px",
        },
      })

      try {
        const { svg } = await mermaid.render(`mermaid-${id}`, chart)
        if (!cancelled && container.current !== null) container.current.innerHTML = svg
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    void render()

    // Re-render on theme change so the diagram follows the rest of the page.
    const observer = new MutationObserver(() => void render())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    })

    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [chart, id])

  if (error !== undefined) {
    return (
      <pre className="text-signal-orange">
        <code>{`Diagram failed to render: ${error}`}</code>
      </pre>
    )
  }

  return (
    <div
      ref={container}
      role="img"
      aria-label="Diagram"
      className="my-6 flex justify-center overflow-x-auto rounded-[10px] border border-line bg-well p-6 [&_svg]:h-auto [&_svg]:max-w-full"
    />
  )
}
