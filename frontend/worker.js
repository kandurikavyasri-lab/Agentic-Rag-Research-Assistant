const DEFAULT_API_BASE = 'https://agentic-rag-research-assistant-7fdh.onrender.com'

function proxyHeaders(headers) {
  const outgoing = new Headers(headers)
  // These are meaningful to the Worker/browser hop, not the upstream API.
  outgoing.delete('host')
  outgoing.delete('origin')
  outgoing.delete('referer')
  outgoing.delete('cf-connecting-ip')
  outgoing.delete('cf-ipcountry')
  return outgoing
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/')) {
      const apiBase = (env.API_BASE || DEFAULT_API_BASE).replace(/\/$/, '')
      const target = `${apiBase}${url.pathname}${url.search}`

      const method = request.method.toUpperCase()
      const init = {
        method,
        headers: proxyHeaders(request.headers),
        redirect: 'manual',
      }
      if (method !== 'GET' && method !== 'HEAD') {
        init.body = request.body
      }

      const response = await fetch(new Request(target, init))
      const headers = new Headers(response.headers)
      headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      headers.set('Pragma', 'no-cache')

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    }

    return env.ASSETS.fetch(request)
  },
}
