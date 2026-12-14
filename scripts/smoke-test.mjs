/**
 * Live end-to-end smoke test.
 *
 *   Terminal 1: npm run dev
 *   Terminal 2: npm run smoke
 *
 * Uploads a generated two-page PDF, asks a question whose answer is in it,
 * verifies citations, deletes the document and removes the test conversation.
 * It never touches other documents.
 */
import { PDFDocument, StandardFonts } from 'pdf-lib'

const base = (process.env.SMOKE_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const name = `smoke-test-${stamp}.pdf`
let documentId = null
let chatId = null
let passed = 0

function ok(label, detail = '') {
  passed += 1
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`)
}

function fail(label, detail) {
  console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  throw new Error(label)
}

async function request(path, options = {}) {
  try {
    return await fetch(`${base}${path}`, { ...options, signal: AbortSignal.timeout(180_000) })
  } catch (error) {
    throw new Error(
      `Could not reach ${base}${path}. Is the dev server running? (${error instanceof Error ? error.message : error})`,
    )
  }
}

async function makePdf() {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const pages = [
    'Project Atlas internal report. The launch code is ORBIT-42. The mission window opens in March.',
    'The backup launch code is COMET-7. Operators must verify the primary code before launch.',
  ]
  for (const text of pages) {
    const page = pdf.addPage([612, 792])
    page.drawText(text, { x: 50, y: 720, size: 12, font, maxWidth: 500, lineHeight: 16 })
  }
  return pdf.save()
}

function parseSse(raw) {
  return raw
    .split('\n\n')
    .map((frame) => frame.split('\n').find((line) => line.startsWith('data:')))
    .filter(Boolean)
    .map((line) => JSON.parse(line.slice(5)))
}

try {
  const statusResponse = await request('/api/status')
  if (!statusResponse.ok) fail('GET /api/status', `HTTP ${statusResponse.status}`)
  const status = await statusResponse.json()
  ok('API status', `mode=${status.mode}, ${status.documentCount} docs, ${status.chunkCount} chunks`)

  const homepage = await request('/')
  const html = await homepage.text()
  if (!homepage.ok || !/Agent\s*RAG/i.test(html)) fail('GET / homepage', `HTTP ${homepage.status}`)
  ok('Workspace page renders')
  if (homepage.headers.get('x-content-type-options') !== 'nosniff') fail('Security headers')
  ok('Security headers present')

  const dashboard = await request('/dashboard')
  if (!dashboard.ok || !/Research overview/i.test(await dashboard.text())) fail('GET /dashboard')
  ok('Overview dashboard renders')

  const pdf = await makePdf()
  const form = new FormData()
  form.append('files', new File([pdf], name, { type: 'application/pdf' }))
  const upload = await request('/api/documents', { method: 'POST', body: form })
  const uploaded = await upload.json()
  if (upload.status !== 201 || uploaded.docs?.length !== 1) {
    fail('Upload PDF', JSON.stringify(uploaded).slice(0, 400))
  }
  documentId = uploaded.docs[0].id
  ok('Upload PDF', `${uploaded.docs[0].pages} pages, ${uploaded.docs[0].chunks} chunks`)

  const answerResponse = await request('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'What is the launch code in the Project Atlas report?',
      history: [],
    }),
  })
  if (!answerResponse.ok) fail('POST /api/chat', `HTTP ${answerResponse.status}`)
  const events = parseSse(await answerResponse.text())
  chatId = events.find((event) => event.type === 'chat')?.chatId ?? null
  const answer = events
    .filter((event) => event.type === 'token')
    .map((event) => event.text)
    .join('')
  const done = events.find((event) => event.type === 'done')
  const sources = done?.sources ?? []

  if (!answer.includes('ORBIT-42')) fail('Grounded answer', answer.slice(0, 300))
  if (!sources.length) fail('Citation sources', 'no sources returned')
  // Other documents in the library may legitimately be retrieved too; the
  // uploaded PDF must be cited with a real page, and every source must be valid.
  if (!sources.some((source) => source.docName === name && source.page >= 1)) {
    fail('Citation integrity', JSON.stringify(sources.map((source) => [source.docName, source.page])))
  }
  if (!sources.every((source) => typeof source.docName === 'string' && source.page >= 1)) {
    fail('Citation integrity', JSON.stringify(sources.map((source) => [source.docName, source.page])))
  }
  ok('Grounded answer', answer.includes('ORBIT-42') ? 'found ORBIT-42' : '')
  ok('Page citations', `${sources.length} source(s), page ${sources[0].page}`)

  const [chatList] = await Promise.all([request('/api/chats')])
  if (!chatList.ok) fail('GET /api/chats')
  const chats = (await chatList.json()).chats ?? []
  if (chatId && !chats.some((chat) => chat.id === chatId)) fail('Chat persistence')
  ok('Conversation persisted', chatId ? chatId.slice(0, 8) : 'disabled')

  const deletion = await request(`/api/documents/${documentId}`, { method: 'DELETE' })
  if (!deletion.ok) fail('Delete document', `HTTP ${deletion.status}`)
  documentId = null
  const after = await (await request('/api/status')).json()
  ok('Document deleted', `${after.documentCount} documents remain`)

  if (chatId) {
    await request(`/api/chats/${chatId}`, { method: 'DELETE' })
    chatId = null
  }
  ok('Test conversation cleaned up')

  console.log(`\n${passed} live checks passed against ${base}`)
} catch (error) {
  console.error(`\nSmoke test failed: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
} finally {
  try {
    if (documentId) await request(`/api/documents/${documentId}`, { method: 'DELETE' })
    if (chatId) await request(`/api/chats/${chatId}`, { method: 'DELETE' })
  } catch {
    // Best-effort cleanup.
  }
}
