"use client"

import { Moon, Sun } from "lucide-react"
import { useEffect, useState } from "react"

export type Theme = "dark" | "light"

/** Read by the inline boot script and by this component — one storage key, one place. */
export const THEME_STORAGE_KEY = "lattice-theme"

/**
 * Dark/light switch.
 *
 * The applied theme is whatever `data-theme` already says — the inline script in the
 * document head set it before first paint — so this component never fights the DOM on
 * hydration and there is no flash of the wrong palette.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("dark")
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const current = document.documentElement.dataset["theme"]
    setTheme(current === "light" ? "light" : "dark")
    setMounted(true)
  }, [])

  const toggle = (): void => {
    const next: Theme = theme === "dark" ? "light" : "dark"
    document.documentElement.dataset["theme"] = next
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Private browsing denies storage; the choice simply lasts for this page view.
    }
    setTheme(next)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
      className="flex size-9 items-center justify-center rounded-[3px] border border-line-strong text-ink-muted hover:border-ink hover:text-ink"
    >
      {/* Until mounted the icon would be a guess, so render the neutral one. */}
      {mounted && theme === "light" ? <Moon className="size-4" /> : <Sun className="size-4" />}
    </button>
  )
}
