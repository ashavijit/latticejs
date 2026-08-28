import { ArrowRight, Clock, Hash } from "lucide-react"
import Link from "next/link"
import { Reveal } from "@/components/ui/reveal"
import type { BlogPost } from "@/lib/blog"
import { cn } from "@/lib/utils"

/**
 * A series rendered as the path it is.
 *
 * These posts build on each other, so a uniform grid of equal cards actively misleads —
 * it suggests four interchangeable articles. A numbered spine with each part hanging off
 * it reads in the order it was written, and shows what each part covers before you commit
 * to forty minutes of reading.
 */
export function ReadingPath({ posts }: { posts: readonly BlogPost[] }) {
  return (
    <ol className="relative flex flex-col">
      {/* The spine, stopping at the last marker rather than running past it. */}
      <span
        aria-hidden
        className="absolute left-[19px] top-3 bottom-16 hidden w-px bg-line sm:block"
      />

      {posts.map((post, index) => (
        <Reveal as="li" key={post.slug} delay={index * 70} className="relative">
          <Link
            href={post.href}
            className="group flex flex-col gap-5 py-6 sm:flex-row sm:gap-8 sm:py-8"
          >
            {/* Marker: the part number doubles as the step in the path. */}
            <span
              className={cn(
                "relative z-10 hidden size-10 shrink-0 items-center justify-center rounded-full",
                "border border-line bg-canvas font-mono text-caption text-ink-muted",
                "transition-colors duration-150 ease-mechanical",
                "group-hover:border-signal-orange group-hover:text-ink sm:flex",
              )}
            >
              {String(post.part ?? index + 1).padStart(2, "0")}
            </span>

            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-faint">
                <span className="sm:hidden">Part {post.part ?? index + 1}</span>
                <span className="flex items-center gap-[6px]">
                  <Clock className="size-3" />
                  {post.readingMinutes} min
                </span>
                <span className="flex items-center gap-[6px]">
                  <Hash className="size-3" />
                  {post.sectionCount} sections
                </span>
                <span>{post.dateLabel}</span>
              </div>

              <h3 className="text-heading font-normal leading-[1.15] tracking-[-1.12px] text-ink sm:text-[28px]">
                {post.title}
              </h3>

              <p className="max-w-2xl text-body text-ink-muted">{post.description}</p>

              {/* What's inside: real section titles, not invented marketing bullets. */}
              {post.topics.length > 0 ? (
                <ul className="flex flex-wrap gap-2 pt-1">
                  {post.topics.map((topic) => (
                    <li
                      key={topic}
                      className="rounded-[3px] border border-line px-2 py-1 text-caption text-ink-subtle"
                    >
                      {topic}
                    </li>
                  ))}
                </ul>
              ) : null}

              <span className="flex items-center gap-2 pt-2 font-mono text-caption uppercase tracking-[-0.24px] text-ink-subtle group-hover:text-ink">
                Read part {post.part ?? index + 1}
                <ArrowRight className="size-3 transition-transform duration-150 ease-mechanical group-hover:translate-x-1" />
              </span>
            </div>
          </Link>

          {index < posts.length - 1 ? <span className="block h-px bg-line sm:ml-[72px]" /> : null}
        </Reveal>
      ))}
    </ol>
  )
}
