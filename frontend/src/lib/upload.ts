import type { Doc } from './types'

export type UploadPayload = {
  docs?: Doc[]
  errors?: string[]
  warnings?: string[]
  error?: string
}

export type ParsedUploadResponse = {
  payload: UploadPayload
  /** True when the body was not JSON, e.g. an empty 502 from a gateway. */
  unstructured: boolean
}

/**
 * Actionable message for a failed upload.
 *
 * A gateway in front of the dev server answers with 502/503/504 and an empty
 * body when Next.js is stopped or restarting. Without this mapping the UI can
 * only say "unexpected response", which hides the real fix: start the server.
 */
export function uploadStatusMessage(status: number, statusText = ''): string {
  const label = statusText ? `${status} ${statusText}` : String(status || 'unknown')

  if (status === 502 || status === 503 || status === 504) {
    return `The app server is not responding (${label}). Start it with "npm run dev" in the project folder, wait for "Ready", then retry the upload.`
  }
  if (status === 413) {
    return 'The upload was rejected as too large. Try a smaller file, or raise MAX_FILE_MB and restart the server.'
  }
  if (status === 404) {
    return `The upload endpoint was not found (${label}). Make sure this project's server is running, then retry.`
  }
  if (status >= 500) {
    return `The server failed while indexing the upload (${label}). Check the server terminal for the error, then retry.`
  }
  return `The upload failed (${label}). Please retry.`
}

/**
 * Parse an upload response without ever showing raw HTML from a proxy.
 * JSON contract errors are preserved; anything else becomes a useful message.
 */
export function parseUploadResponse(
  status: number,
  body: string,
  statusText = '',
): ParsedUploadResponse {
  const trimmed = body.trim()

  if (trimmed) {
    try {
      const value = JSON.parse(trimmed) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return { payload: value as UploadPayload, unstructured: false }
      }
    } catch {
      // Fall through to the status-based message.
    }
  }

  return {
    payload: { error: uploadStatusMessage(status, statusText) },
    unstructured: true,
  }
}
