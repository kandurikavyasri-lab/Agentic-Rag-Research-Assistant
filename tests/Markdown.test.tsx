import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Markdown from '@/components/Markdown'

afterEach(cleanup)

describe('Markdown citations', () => {
  it('renders bracketed source numbers as clickable chips', () => {
    const onCite = vi.fn()
    render(<Markdown onCite={onCite}>{'The model reaches 28.4 BLEU on the task [1], and 41.8 on the other [2][3].'}</Markdown>)

    const chips = screen.getAllByRole('button')
    expect(chips).toHaveLength(3)
    expect(chips[0]).toHaveTextContent('1')

    fireEvent.click(chips[2])
    expect(onCite).toHaveBeenCalledWith(3)
  })

  it('finds citations inside bold and emphasised text', () => {
    const onCite = vi.fn()
    render(<Markdown onCite={onCite}>{'**A bold claim [4]** and an *emphasised claim [5]*.'}</Markdown>)

    fireEvent.click(screen.getByRole('button', { name: '4' }))
    fireEvent.click(screen.getByRole('button', { name: '5' }))
    expect(onCite).toHaveBeenNthCalledWith(1, 4)
    expect(onCite).toHaveBeenNthCalledWith(2, 5)
  })

  it('does not preserve javascript: links', () => {
    const { container } = render(<Markdown onCite={() => undefined}>{'[click](javascript:alert(1))'}</Markdown>)
    expect(container.innerHTML).not.toContain('javascript:')
  })

  it('renders bibliography markers that are not retrieved sources as plain text', () => {
    const onCite = vi.fn()
    const { container } = render(
      <Markdown onCite={onCite} valid={[1]}>
        {'Label smoothing uses 0.1 [36]. The model reaches 28.4 BLEU [1].'}
      </Markdown>,
    )

    const chips = screen.getAllByRole('button')
    expect(chips).toHaveLength(1)
    expect(chips[0]).toHaveTextContent('1')
    expect(container.textContent).toContain('[36]')
  })
})
