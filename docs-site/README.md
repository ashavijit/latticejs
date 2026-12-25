# LatticeJS docs site

Next.js App Router site that renders the repository's `docs/` tree through an MDX
pipeline, with a landing page built from the Factory design system in
[`DESIGN.md`](DESIGN.md).

Deliberately **not** a pnpm workspace member: the Next.js toolchain is irrelevant to
framework development, so it keeps its own `node_modules` and never weighs down
`pnpm install` at the repository root.

```bash
cd docs-site
npm install
npm run dev        # http://localhost:3000
npm run build      # production build, every doc page prerendered
npm run typecheck
```

> Do not run `npm run build` while `npm run dev` is running — they share `.next` and the
> build will clobber the dev server's output. Stop dev first.

## How content works

`docs/**/*.md` is the single source of truth. Nothing is copied, duplicated or
re-authored here.

- **`lib/content.ts`** discovers every markdown file, derives titles from each file's H1,
  builds the section tree, the flat reading order for the pager, and the heading outline
  for the table of contents. Sections are declared once at the top of that file.
- **`lib/mdx.ts`** is the one compile pipeline. It runs in MDX's markdown mode
  (`format: "md"`), so content is parsed as CommonMark — the framework docs discuss
  generics like `Repository<T>` in prose, which a JSX parser would read as components.
- Links between markdown files (`../plan/STATUS.md`) are rewritten to site routes by a
  remark plugin, so the source files stay correct on GitHub.

Adding a page means adding a markdown file to `docs/`. There is no route to write, no
nav entry to register, and no frontmatter to add.

### Markdown support

CommonMark plus GFM plus embedded HTML: tables, task lists, strikethrough, autolinks,
footnotes, definition lists, `<details>`, `<kbd>`, images and figures are all parsed and
styled. Syntax highlighting is dual-themed — every token carries both palettes as CSS
variables and the stylesheet paints whichever the current theme selects.

## How styling works

- **`app/globals.css`** holds the whole design system: the fixed palette, semantic roles
  (`canvas`, `ink`, `line`, `panel`), both theme maps, the animation vocabulary, and the
  `.prose` typography used by every rendered document.
- Components reference **semantic tokens only** (`bg-canvas`, `text-ink-muted`), never
  palette literals. That indirection is what makes light mode a variable swap rather than
  a component rewrite.
- Light/dark is resolved before first paint by an inline script in `app/layout.tsx`
  (stored choice, else OS preference), so there is no flash of the wrong theme.

## Structure

```text
app/            routes: landing, docs index, [...slug] renderer
components/
  ui/           primitives — button, card, mono, reveal, window frame, sparkline
  site/         chrome — nav, footer, sidebar, TOC, pager, theme toggle
  landing/      page sections, each composed from primitives
  visuals/      animated feature illustrations, keyed by a registry
  mdx/          the single MDX element map
lib/            content loader, MDX pipeline, site config, landing copy
```

Each primitive exists once and varies by prop — one `Button` with three variants rather
than three components, one `Reveal` for every entrance animation, one `Card` covering
outline, panel and washed backgrounds.

## Deployment

`npm run build` produces a static export under `docs-site/out/` (`output: "export"` in
`next.config.mjs`), prerendering every documentation route, blog post, tag archive, RSS feed,
sitemap, and OpenGraph image at build time.

The site deploys automatically from `main` (and via manual `workflow_dispatch`) to Cloudflare
Workers Static Assets via [`.github/workflows/deploy-docs.yml`](../.github/workflows/deploy-docs.yml)
and [`docs-site/wrangler.jsonc`](wrangler.jsonc), serving `https://latticejs.avijits.in`.
