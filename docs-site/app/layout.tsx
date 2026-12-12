import { GeistSans } from "geist/font/sans"
import type { Metadata } from "next"
import { IBM_Plex_Mono, JetBrains_Mono } from "next/font/google"
import type { ReactNode } from "react"
import { CommandPalette } from "@/components/site/command-palette"
import { Footer } from "@/components/site/footer"
import { TopNav } from "@/components/site/top-nav"
import { getBlogSearchIndex } from "@/lib/blog"
import { getSearchIndex } from "@/lib/content"
import { site } from "@/lib/site"
import "./globals.css"

/** The instrument voice: labels, eyebrows, status tags, inline code. */
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
})

/**
 * The code-block face.
 *
 * The docs are full of ASCII diagrams drawn with box-drawing characters, and a font that
 * lacks them hands those glyphs to whatever font does have them — usually a CJK face,
 * where box-drawing is full-width. The result is rules at double the advance of the text
 * around them and every diagram torn apart. JetBrains Mono ships the box-drawing range
 * itself, so inside a code block every glyph comes from one font at one width.
 */
const codeMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-code-mono",
  display: "swap",
})

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: `${site.name} — ${site.tagline}`, template: `%s · ${site.name}` },
  description: site.description,
  openGraph: { title: site.name, description: site.description, type: "website" },
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      // The boot script rewrites this before paint; dark is the fallback for no-JS.
      data-theme="dark"
      suppressHydrationWarning
      // Geist is self-hosted by the `geist` package, so the build never depends on a font CDN.
      className={`${GeistSans.variable} ${plexMono.variable} ${codeMono.variable}`}
      style={
        {
          "--font-geist-sans": "var(--font-geist-sans)",
          "--font-mono-face": "var(--font-plex-mono)",
          "--font-code-face": "var(--font-code-mono)",
        } as React.CSSProperties
      }
    >
      <head>
        {/* Resolves the theme before first paint: a stored choice wins, otherwise the OS
            preference. Running here rather than in an effect is what avoids the flash. */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a pre-hydration script has no other injection point.
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem("lattice-theme");var m=window.matchMedia("(prefers-color-scheme: light)").matches;document.documentElement.dataset.theme=s||(m?"light":"dark")}catch(e){document.documentElement.dataset.theme="dark"}})()`,
          }}
        />

        {/* Entrance animations are driven by an observer; without scripts the content is
            simply already there rather than permanently transparent. */}
        <noscript>
          <style>{"[data-reveal]{opacity:1 !important;transform:none !important}"}</style>
        </noscript>
      </head>
      <body className="flex min-h-screen flex-col">
        <TopNav />
        <CommandPalette index={[...getSearchIndex(), ...getBlogSearchIndex()]} />
        <main className="flex-1">{children}</main>
        <Footer />
      </body>
    </html>
  )
}
