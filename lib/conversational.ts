/**
 * Deterministic gate for conversational inputs (greetings, thanks, capability
 * questions). The agent answers these directly without retrieval, even when
 * no documents are indexed.
 *
 * Shared by the agent pipeline and the chat UI so the UI knows a message is
 * conversational and should still be sent to the chat API.
 */

export function demoDirectReply(question: string): string | undefined {
  const flat = question.toLowerCase().replace(/[^a-z0-9\s?]/g, '').replace(/\s+/g, ' ').trim()
  if (flat.length > 90) return undefined

  if (/^(hi|hello|hey|good (morning|afternoon|evening)|greetings)( there)?$/.test(flat)) {
    return 'Hello. I am Agent RAG. Upload PDFs, TXT or Markdown files, then ask a question and I will answer from the indexed evidence with page-level citations.'
  }
  if (/^(thanks|thank you|many thanks|cheers)( so much)?$/.test(flat)) {
    return 'You are welcome. Ask another question whenever you want to dig further into the library.'
  }
  if (/^(what can you do|how does this work|what is this|who are you)\??$/.test(flat)) {
    return 'I am a multi-document research assistant. I plan a search, retrieve passages from every indexed document, check whether the evidence is sufficient, and answer with citations that open at the cited page. Upload documents in the library panel to begin.'
  }
  return undefined
}
