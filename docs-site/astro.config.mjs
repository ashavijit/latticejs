import starlight from "@astrojs/starlight"
import { defineConfig } from "astro/config"

export default defineConfig({
  site: "https://latticejs.dev",
  integrations: [
    starlight({
      title: "LatticeJS",
      description:
        "A modular TypeScript application runtime built around a first-class Application Graph.",
      social: { github: "https://github.com/ashavijit/latticejs" },
      sidebar: [
        { label: "Start here", items: [{ label: "Overview", slug: "index" }] },
        { label: "Packages", autogenerate: { directory: "packages" } },
        { label: "Guides", autogenerate: { directory: "guides" } },
        { label: "Architecture decisions", autogenerate: { directory: "adr" }, collapsed: true },
      ],
    }),
  ],
})
