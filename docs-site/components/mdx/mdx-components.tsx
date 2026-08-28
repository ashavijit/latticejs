import Link from "next/link"
import type { ComponentPropsWithoutRef } from "react"
import { CodeBlock } from "@/components/mdx/code-block"

/**
 * The single element map every rendered document uses.
 *
 * Typography, rhythm and color come from the `.prose` layer in `globals.css`; this map
 * only handles behaviour that CSS cannot — routing internal links through `next/link`,
 * marking external ones, and giving code blocks their copy affordance.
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

  pre: CodeBlock,

  // Wide tables scroll inside their own container rather than stretching the page.
  table: (props: ComponentPropsWithoutRef<"table">) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
}
