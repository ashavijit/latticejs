import Link from "next/link"
import type { ComponentPropsWithoutRef } from "react"
import { CodeBlock } from "@/components/mdx/code-block"
import { Heading } from "@/components/mdx/heading"
import { Mermaid } from "@/components/mdx/mermaid"

/**
 * The single element map every rendered document uses.
 *
 * Typography, rhythm and color come from the `.prose` layer in `globals.css`; this map
 * only handles behaviour that CSS cannot — routing internal links through `next/link`,
 * marking external ones, giving code blocks a copy affordance, giving headings a
 * copy-link, and turning the placeholder a `mermaid` fence leaves behind into a diagram.
 */
export const mdxComponents = {
  a: ({ href = "", children, ...props }: ComponentPropsWithoutRef<"a">) => {
    if (href.startsWith("http")) {
      return (
        <a {...props} href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      )
    }

    if (href.startsWith("#")) {
      return (
        <a {...props} href={href}>
          {children}
        </a>
      )
    }

    return (
      <Link {...props} href={href}>
        {children}
      </Link>
    )
  },

  h2: (props: ComponentPropsWithoutRef<"h2">) => <Heading as="h2" {...props} />,
  h3: (props: ComponentPropsWithoutRef<"h3">) => <Heading as="h3" {...props} />,
  h4: (props: ComponentPropsWithoutRef<"h4">) => <Heading as="h4" {...props} />,

  pre: CodeBlock,

  // `remarkMermaid` replaces diagram fences with an empty div carrying the source.
  div: ({ children, ...props }: ComponentPropsWithoutRef<"div">) => {
    const chart = (props as Record<string, unknown>)["data-mermaid"]
    if (typeof chart === "string") return <Mermaid chart={chart} />

    return <div {...props}>{children}</div>
  },

  // Wide tables scroll inside their own container rather than stretching the page.
  table: (props: ComponentPropsWithoutRef<"table">) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
}
