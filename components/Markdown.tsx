'use client'

import { Fragment, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

function withCitations(children: ReactNode, onCite: (n: number) => void, valid: Set<number> | null): ReactNode[] {
  const nodes = Array.isArray(children) ? children : [children]
  const output: ReactNode[] = []

  nodes.forEach((node, nodeIndex) => {
    if (typeof node !== 'string') {
      output.push(<Fragment key={`node-${nodeIndex}`}>{node}</Fragment>)
      return
    }

    const parts = node.split(/(\[\d{1,2}\])/g)
    parts.forEach((part, partIndex) => {
      const match = /^\[(\d{1,2})\]$/.exec(part)
      if (!match) {
        if (part) output.push(<Fragment key={`text-${nodeIndex}-${partIndex}`}>{part}</Fragment>)
        return
      }
      const n = Number(match[1])
      // Markers that do not resolve to a retrieved source stay verbatim; source
      // text often contains its own bibliography numbers such as [36].
      if (valid && !valid.has(n)) {
        output.push(<Fragment key={`text-${nodeIndex}-${partIndex}`}>{part}</Fragment>)
        return
      }
      output.push(
        <button
          key={`cite-${nodeIndex}-${partIndex}`}
          type="button"
          className="cite-chip"
          title={`Open source ${n}`}
          onClick={() => onCite(n)}
        >
          {n}
        </button>,
      )
    })
  })

  return output
}

type Props = {
  children: string
  onCite: (n: number) => void
  /** Source numbers that resolve to a document; other markers render as text. */
  valid?: number[]
}

export default function Markdown({ children, onCite, valid }: Props) {
  const allowed = valid ? new Set(valid) : null

  return (
    <div className="answer">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children: content }) => <p>{withCitations(content, onCite, allowed)}</p>,
          li: ({ children: content }) => <li>{withCitations(content, onCite, allowed)}</li>,
          td: ({ children: content }) => <td>{withCitations(content, onCite, allowed)}</td>,
          strong: ({ children: content }) => <strong>{withCitations(content, onCite, allowed)}</strong>,
          em: ({ children: content }) => <em>{withCitations(content, onCite, allowed)}</em>,
          blockquote: ({ children: content }) => <blockquote>{withCitations(content, onCite, allowed)}</blockquote>,
          a: ({ href, children: content }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {content}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
