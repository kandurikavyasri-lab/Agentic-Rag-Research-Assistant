// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  assessRetrieval,
  createRelevanceModel,
  questionTerms,
  termMatches,
} from '@/lib/relevance'

const PYTHON_PAGES = [
  {
    page: 108,
    text: 'Python file types include text, binary and CSV files. The open function accepts mode strings such as r and w.',
  },
  {
    page: 75,
    text: 'String methods such as split, join and replace operate on Python strings. Learning Python is easier with worked examples.',
  },
  {
    page: 76,
    text: 'A virtual machine isolates bytecode execution. Machine code differs from Python bytecode and is not portable.',
  },
]

describe('question terms', () => {
  it('removes question scaffolding but keeps the topic', () => {
    expect(questionTerms('According to the document, what is machine learning?')).toEqual([
      'machine',
      'learning',
    ])
    expect(questionTerms('Please explain the BLEU score on WMT 2014')).toEqual([
      'bleu',
      'score',
      'wmt',
      '2014',
    ])
  })

  it('matches simple word variants without matching unrelated short words', () => {
    expect(termMatches('reach', 'reaches')).toBe(true)
    expect(termMatches('limitation', 'limitations')).toBe(true)
    expect(termMatches('thin', 'thinking')).toBe(false)
    expect(termMatches('28.4', '28.40')).toBe(false)
  })
})

describe('evidence relevance', () => {
  const threshold = 0.45

  it('rejects Python pages that only contain fragments of a machine-learning question', () => {
    const model = createRelevanceModel(
      'What is machine learning?',
      PYTHON_PAGES.map((page) => page.text),
      threshold,
    )

    for (const page of PYTHON_PAGES) {
      const evidence = model.assess(page.text, `python-notes.pdf`)
      expect(evidence.relevant, `page ${page.page}: ${evidence.reason}`).toBe(false)
      expect(evidence.matchedTerms.length).toBeLessThan(2)
    }
  })

  it('accepts a passage that actually explains machine learning', () => {
    const text =
      'Machine learning models learn patterns from training data. Supervised learning maps labelled examples to predictions.'
    const model = createRelevanceModel('What is machine learning?', [text], threshold)
    const evidence = model.assess(text, 'ml-basics.pdf')

    expect(evidence.relevant).toBe(true)
    expect(evidence.phrase).toBe(true)
    expect(evidence.coverage).toBe(1)
    expect(evidence.score).toBeGreaterThanOrEqual(threshold)
  })

  it('requires words from a two-topic question to occur together', () => {
    const scattered =
      'A virtual machine isolates bytecode from the operating system and provides a portable execution target for many languages and runtimes. It is not a hardware processor and does not execute native instructions directly. This chapter explains learning Python with small examples, exercises and worked solutions for beginners.'
    const model = createRelevanceModel('Explain machine learning', [scattered], threshold)
    const evidence = model.assess(scattered, 'python-notes.pdf')

    expect(evidence.matchedTerms).toEqual(['machine', 'learning'])
    expect(evidence.phrase).toBe(false)
    expect(evidence.proximity).toBeLessThan(1)
    expect(evidence.relevant).toBe(false)
  })

  it('rejects a document that mentions the topic but not the asked-for fact', () => {
    const text =
      'The transformer model reaches 91.2 percent accuracy on the WMT 2014 English to German translation task.'
    const model = createRelevanceModel(
      'What was the carbon footprint of training the transformer?',
      [text],
      threshold,
    )
    const evidence = model.assess(text, 'attention.pdf')

    expect(evidence.matchedTerms).toEqual(['transformer'])
    expect(evidence.relevant).toBe(false)
  })

  it('filters the retrieved set down to genuinely relevant passages', () => {
    const candidates = [
      { text: PYTHON_PAGES[0].text, docName: 'python-notes.pdf', page: 108 },
      { text: PYTHON_PAGES[1].text, docName: 'python-notes.pdf', page: 75 },
      {
        text: 'Machine learning is a field where models learn patterns from data rather than following hand-written rules.',
        docName: 'ml-basics.pdf',
        page: 3,
      },
    ]
    const assessed = assessRetrieval(
      'What is machine learning?',
      candidates,
      candidates.map((candidate) => candidate.text),
      threshold,
    )

    expect(assessed.relevant).toHaveLength(1)
    expect(assessed.relevant[0].item.page).toBe(3)
    expect(assessed.relevant[0].item.docName).toBe('ml-basics.pdf')
  })
})
