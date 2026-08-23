# LatticeJS docs site

Astro Starlight site rendering the repository's `docs/` tree. Deliberately **not** a pnpm
workspace member: the Astro toolchain is heavy and irrelevant to framework development, so
it keeps its own `node_modules`.

```bash
cd docs-site
npm install
npm run dev      # syncs docs/ into src/content/docs, then serves
npm run build    # static site in dist/
```

`scripts/sync-docs.mjs` copies `docs/{packages,guides,adr}/*.md` into Starlight's content
directory, promoting each file's leading `# H1` to the frontmatter Starlight requires. The
repo docs remain the single source of truth — everything under `src/content/docs/` except
`index.mdx` is generated and gitignored.

Deployment target is not chosen yet; `astro.config.mjs` assumes `latticejs.dev` and any
static host (Pages, Netlify, Vercel) works.
