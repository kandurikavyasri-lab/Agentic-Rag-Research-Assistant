// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseUploadResponse, uploadStatusMessage } from '@/lib/upload'

describe('upload response handling', () => {
  it('explains an empty gateway 502 instead of returning a blank error', () => {
    const { payload, unstructured } = parseUploadResponse(502, '', 'Bad Gateway')

    expect(unstructured).toBe(true)
    expect(payload.error).toContain('502 Bad Gateway')
    expect(payload.error).toMatch(/npm run dev/)
    expect(payload.error).toMatch(/not responding/i)
  })

  it('does not leak an HTML proxy page into the UI', () => {
    const html = '<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>'
    const { payload, unstructured } = parseUploadResponse(502, html)

    expect(unstructured).toBe(true)
    expect(payload.error).toBeDefined()
    expect(payload.error).not.toContain('<html>')
    expect(payload.error).not.toContain('nginx')
  })

  it('keeps the JSON contract for validation errors', () => {
    const body = JSON.stringify({
      docs: [],
      errors: ['scan.pdf: no selectable text was found.'],
      warnings: [],
    })
    const { payload, unstructured } = parseUploadResponse(422, body)

    expect(unstructured).toBe(false)
    expect(payload.errors).toEqual(['scan.pdf: no selectable text was found.'])
  })

  it('keeps a successful JSON payload intact', () => {
    const body = JSON.stringify({ docs: [{ id: 'doc-1', name: 'paper.pdf' }] })
    const { payload, unstructured } = parseUploadResponse(201, body)

    expect(unstructured).toBe(false)
    expect(payload.docs?.[0]?.name).toBe('paper.pdf')
  })

  it('maps common proxy and limit statuses to actionable messages', () => {
    expect(uploadStatusMessage(413)).toMatch(/MAX_FILE_MB/)
    expect(uploadStatusMessage(504)).toMatch(/not responding/i)
    expect(uploadStatusMessage(500)).toMatch(/server terminal/i)
    expect(uploadStatusMessage(400)).toMatch(/retry/i)
  })
})
