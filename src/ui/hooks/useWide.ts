/**
 * Whether the screen is laptop-wide (Tailwind's lg, 1024px).
 *
 * Most of the wide layout is plain lg: classes. This is for the few pieces whose
 * size is a number rather than a class — the clock disc, the drawn shapes —
 * which cannot respond to a media query on their own.
 */

import { useEffect, useState } from 'react'

const WIDE = '(min-width: 1024px)'

export function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches)

  useEffect(() => {
    const media = window.matchMedia(WIDE)
    const onChange = () => setWide(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  return wide
}
