/**
 * How long a quiz will run, now that each question carries its own time.
 *
 * Each section is dealt its own draw from the pool, and the draw matches each
 * paper's length to the pool's average question (core/questionDraw.ts), so the
 * figure to expect is `typicalMs`: count x average time. The range is what any
 * draw could come to, for when the pool cannot be balanced. The gap between
 * questions counts too, once between each pair. Time on the answer screen is
 * the instructor's to set live, so it is not in the estimate.
 */

export interface DurationRange {
  minMs: number
  maxMs: number
  /** What a section's quiz should run to: the draw aims every paper here. */
  typicalMs: number
}

export function estimateQuizDuration(
  questionTimesMs: readonly number[],
  questionCount: number,
  transitionMs: number,
): DurationRange | null {
  const count = Math.min(questionCount, questionTimesMs.length)
  if (count <= 0) return null
  const sorted = [...questionTimesMs].sort((a, b) => a - b)
  const sum = (times: number[]) => times.reduce((total, t) => total + t, 0)
  const gaps = (count - 1) * Math.max(0, transitionMs)
  const average = sum(sorted) / sorted.length
  return {
    minMs: sum(sorted.slice(0, count)) + gaps,
    maxMs: sum(sorted.slice(-count)) + gaps,
    typicalMs: Math.round(average * count) + gaps,
  }
}

/** A dealt paper's running time: its questions' times, plus the gaps between. */
export function paperDuration(questionTimesMs: readonly number[], transitionMs: number): number {
  const gaps = Math.max(0, questionTimesMs.length - 1) * Math.max(0, transitionMs)
  return questionTimesMs.reduce((total, t) => total + t, 0) + gaps
}

/** "1 min 40 s", "2 min", "45 s". */
export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes === 0) return `${seconds} s`
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`
}
