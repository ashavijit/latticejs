import { GeistMono } from "geist/font/mono"
import { GeistPixelSquare } from "geist/font/pixel"
import { GeistSans } from "geist/font/sans"
import type { Metadata } from "next"
import { JetBrains_Mono } from "next/font/google"
import type { ReactNode } from "react"
import { CommandPalette } from "@/components/site/command-palette"
import { Footer } from "@/components/site/footer"
import { TopNav } from "@/components/site/top-nav"
import { getBlogSearchIndex } from "@/lib/blog"
import { getSearchIndex } from "@/lib/content"
import { site } from "@/lib/site"
import "./globals.css"

/** Code block font: JetBrains Mono guarantees box-drawing symmetry. */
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
      // Geist Sans, Mono & Pixel are self-hosted by the `geist` package.
      className={`${GeistSans.variable} ${GeistMono.variable} ${GeistPixelSquare.variable} ${codeMono.variable}`}
      style={
        {
          "--font-geist-sans": "var(--font-geist-sans)",
          "--font-mono-face": "var(--font-geist-mono)",
          "--font-pixel-face": "var(--font-geist-pixel-square)",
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
