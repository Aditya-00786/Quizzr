/**
 * Markdown + LaTeX rendering for question and option text (PRD §9.2).
 *
 * KaTeX over MathJax, per the PRD's decision: synchronous render, no layout
 * shift on the projector, smaller trusted surface. `throwOnError: false` and
 * `trust: false`.
 *
 * SECURITY NOTE, and the reason this is hand-rolled rather than marked +
 * DOMPurify: question text is authored by staff — including TAs, who at BITS are
 * frequently students — and rendered on every phone in the room. A markdown
 * pipeline that emits HTML would make an authored `<img onerror=…>` a
 * cross-site-scripting vector aimed at the whole class.
 *
 * So markdown becomes React NODES, never HTML. The only innerHTML in the file is
 * KaTeX's own output, which is generated from the parsed TeX AST with trust
 * disabled and cannot contain raw markup from the author.
 */

import katex from 'katex'
import 'katex/dist/katex.min.css'
import { Fragment, type ReactNode } from 'react'

interface Segment {
  kind: 'text' | 'math'
  value: string
  display?: boolean
}

/** Splits on $$…$$ and $…$, leaving escaped \$ alone. */
export function splitMath(input: string): Segment[] {
  const segments: Segment[] = []
  let buffer = ''
  let i = 0

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ kind: 'text', value: buffer })
      buffer = ''
    }
  }

  while (i < input.length) {
    const char = input[i]!

    if (char === '\\' && input[i + 1] === '$') {
      buffer += '$'
      i += 2
      continue
    }

    if (char === '$') {
      const display = input[i + 1] === '$'
      const fence = display ? '$$' : '$'
      const end = input.indexOf(fence, i + fence.length)

      if (end === -1) {
        // Unterminated delimiter: treat it as literal text rather than eating
        // the rest of the question.
        buffer += char
        i += 1
        continue
      }

      flush()
      segments.push({
        kind: 'math',
        value: input.slice(i + fence.length, end),
        display,
      })
      i = end + fence.length
      continue
    }

    buffer += char
    i += 1
  }

  flush()
  return segments
}

function renderMath(tex: string, display: boolean): { html: string; error: string | null } {
  try {
    return {
      html: katex.renderToString(tex, {
        displayMode: display,
        throwOnError: false,
        trust: false,
        strict: false,
        output: 'html',
      }),
      error: null,
    }
  } catch (e) {
    return { html: '', error: e instanceof Error ? e.message : 'Invalid LaTeX' }
  }
}

/**
 * Inline markdown, as React nodes: **bold**, *italic*, `code`.
 *
 * Intentionally small. A question stem needs emphasis and inline code; it does
 * not need tables, images or links, and every construct left out is one that
 * cannot go wrong on a projector at 15 metres.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let n = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    const token = match[0]
    const key = `${keyPrefix}-i${n++}`

    if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded bg-surface-sunken px-1 py-0.5 font-mono text-[0.9em]">
          {token.slice(1, -1)}
        </code>,
      )
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    }
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

export function MarkdownMath({
  source,
  className,
  block = false,
}: {
  source: string
  className?: string
  /** Render paragraphs and line breaks; off for a single-line option. */
  block?: boolean
}) {
  const segments = splitMath(source)

  const rendered = segments.map((segment, index) => {
    if (segment.kind === 'math') {
      const { html, error } = renderMath(segment.value, segment.display === true)
      if (error) {
        return (
          <span
            key={index}
            className="rounded bg-bad-wash px-1 font-mono text-[0.9em] text-bad"
            title={error}
          >
            {segment.value}
          </span>
        )
      }
      return (
        <span
          key={index}
          className={segment.display ? 'my-2 block overflow-x-auto' : undefined}
          // KaTeX output only. No author-supplied markup reaches this.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )
    }

    if (!block) return <Fragment key={index}>{renderInline(segment.value, String(index))}</Fragment>

    // Preserve authored line breaks; blank lines become paragraph spacing.
    const lines = segment.value.split('\n')
    return (
      <Fragment key={index}>
        {lines.map((line, lineIndex) => (
          <Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}
            {renderInline(line, `${index}-${lineIndex}`)}
          </Fragment>
        ))}
      </Fragment>
    )
  })

  return <span className={className}>{rendered}</span>
}

/**
 * Whether every math segment is valid TeX. The editor uses this at the publish
 * gate, where §9.2 wants invalid LaTeX to block — core/ cannot check it because
 * it holds no vendor imports.
 *
 * Note the deliberate difference from display: rendering uses
 * throwOnError:false so a typo shows as red text rather than blanking a live
 * question, but VALIDATION has to use throwOnError:true or it would report every
 * malformed expression as fine.
 */
export function findLatexErrors(source: string): string[] {
  const errors: string[] = []

  for (const segment of splitMath(source)) {
    if (segment.kind !== 'math') continue
    try {
      katex.renderToString(segment.value, {
        displayMode: segment.display === true,
        throwOnError: true,
        trust: false,
        strict: false,
      })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : `Invalid LaTeX: ${segment.value}`)
    }
  }

  return errors
}
