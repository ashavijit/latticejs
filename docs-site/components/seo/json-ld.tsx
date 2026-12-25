/** Renders JSON-LD structured data for Search / Schema.org / AMP rich results. */
export function JsonLd({ data }: { readonly data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD serialized strictly via JSON.stringify.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  )
}
