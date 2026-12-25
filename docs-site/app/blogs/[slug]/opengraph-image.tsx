import { ImageResponse } from "next/og"
import { findPost, getPosts } from "@/lib/blog"

export const dynamic = "force-static"
export const alt = "LatticeJS"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

export function generateStaticParams(): { slug: string }[] {
  return getPosts().map((post) => ({ slug: post.slug }))
}

/**
 * The share card for a post.
 *
 * Built at build time in the site's own visual language — obsidian canvas, an ember
 * bloom in the corner, the wordmark in the instrument voice — so a link pasted into Slack
 * looks like the site rather than like an unfurled URL.
 */
export default async function OpenGraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const post = findPost((await params).slug)

  const title = post?.title ?? "LatticeJS"
  const description = post?.description ?? ""
  const meta = [
    post?.series !== undefined && post.part !== undefined ? `Part ${post.part}` : undefined,
    post !== undefined ? `${post.sectionCount} sections` : undefined,
    post !== undefined ? `${post.readingMinutes} min read` : undefined,
  ].filter(Boolean)

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        backgroundColor: "#101010",
        backgroundImage:
          "radial-gradient(120% 95% at 4% -18%, rgba(16,185,129,0.5) 0%, rgba(16,185,129,0.12) 26%, rgba(16,185,129,0) 60%)",
        color: "#eeeeee",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ width: 12, height: 12, borderRadius: 999, background: "#10b981" }} />
        <div style={{ fontSize: 22, letterSpacing: 6, color: "#eeeeee" }}>LATTICE</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            fontSize: title.length > 46 ? 62 : 74,
            lineHeight: 1.05,
            letterSpacing: -2.2,
            maxWidth: 980,
          }}
        >
          {title}
        </div>

        {description.length > 0 ? (
          <div style={{ fontSize: 27, lineHeight: 1.4, color: "#8a8380", maxWidth: 900 }}>
            {description.length > 150 ? `${description.slice(0, 147)}…` : description}
          </div>
        ) : null}
      </div>

      <div
        style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 21, color: "#b8b3b0" }}
      >
        {meta.map((entry, index) => (
          <div key={entry as string} style={{ display: "flex", alignItems: "center", gap: 20 }}>
            {index > 0 ? <div style={{ color: "#4d4947" }}>·</div> : null}
            <div>{entry as string}</div>
          </div>
        ))}
      </div>
    </div>,
    size,
  )
}
