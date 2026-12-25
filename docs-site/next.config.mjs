/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  images: {
    unoptimized: true,
  },
  // The docs live in ../docs and are read at build time by lib/content.ts, so the tracing
  // root has to include the repository, not just this directory.
  outputFileTracingRoot: new URL("..", import.meta.url).pathname,
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
}

export default nextConfig
