import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { LanguageCode } from './i18n'

export type SpeechPhase = 'idle' | 'listening' | 'processing' | 'error'

export type SpeechMessages = {
  unsupported: string
  denied: string
  audioCapture: string
  noSpeech: string
  network: string
  languageUnsupported: string
  aborted: string
  unexpected: string
  startFailed: string
}

const DEFAULT_MESSAGES: SpeechMessages = {
  unsupported: 'Voice input is not supported in this browser. You can still type your question.',
  denied:
    'Microphone access was denied. Allow microphone access in your browser settings and try again.',
  audioCapture: 'No microphone was found. Check that a microphone is connected and available.',
  noSpeech: 'No speech was detected. Try again and speak clearly into the microphone.',
  network:
    'Speech recognition could not reach the browser speech service. Check your connection and try again.',
  languageUnsupported:
    'The selected language is not supported by this browser. Try another language or type instead.',
  aborted: 'Voice input was cancelled.',
  unexpected: 'Speech recognition stopped unexpectedly. Try again or type your question instead.',
  startFailed: 'Voice input could not start. Check microphone permission and try again.',
}

type SpeechAlternative = {
  transcript: string
}

type SpeechResult = {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: SpeechAlternative | undefined
}

type SpeechResultList = {
  readonly length: number
  readonly [index: number]: SpeechResult | undefined
}

type SpeechResultEvent = {
  readonly resultIndex: number
  readonly results: SpeechResultList
}

type SpeechErrorEvent = {
  readonly error: string
  readonly message?: string
}

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start: () => void
  stop: () => void
  abort: () => void
  onstart: (() => void) | null
  onresult: ((event: SpeechResultEvent) => void) | null
  onerror: ((event: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

type Options = {
  onFinal: (transcript: string) => void
  language: LanguageCode
  messages?: Partial<SpeechMessages>
}

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const candidate = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null
}

function messageFor(code: string, messages: SpeechMessages): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return messages.denied
    case 'audio-capture':
      return messages.audioCapture
    case 'no-speech':
      return messages.noSpeech
    case 'network':
      return messages.network
    case 'language-not-supported':
      return messages.languageUnsupported
    case 'aborted':
      return messages.aborted
    default:
      return messages.unexpected
  }
}

export function useSpeechRecognition({ onFinal, language, messages }: Options) {
  const [phase, setPhase] = useState<SpeechPhase>('idle')
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const phaseRef = useRef<SpeechPhase>('idle')
  const errorRef = useRef<string | null>(null)
  const cancelledRef = useRef(false)
  const heardRef = useRef(false)
  const languageRef = useRef<LanguageCode>(language)
  const messagesRef = useRef<SpeechMessages>({ ...DEFAULT_MESSAGES, ...messages })
  const onFinalRef = useRef(onFinal)

  const supported = useMemo(() => getSpeechRecognition() !== null, [])

  useEffect(() => {
    onFinalRef.current = onFinal
  }, [onFinal])

  useEffect(() => {
    languageRef.current = language
    const recognition = recognitionRef.current
    if (recognition && phaseRef.current === 'idle') recognition.lang = language
  }, [language])

  useEffect(() => {
    messagesRef.current = { ...DEFAULT_MESSAGES, ...messages }
  }, [messages])

  const updatePhase = useCallback((next: SpeechPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const handleResult = useCallback((event: SpeechResultEvent) => {
    const finalParts: string[] = []
    const interimParts: string[] = []

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      if (!result) continue
      const transcript = result[0]?.transcript ?? ''
      if (result.isFinal) finalParts.push(transcript)
      else interimParts.push(transcript)
    }

    if (interimParts.length) heardRef.current = true
    setInterim(interimParts.join(' ').trim())

    if (finalParts.length) {
      heardRef.current = true
      onFinalRef.current(finalParts.join(' '))
    }
  }, [])

  const handleError = useCallback(
    (event: SpeechErrorEvent) => {
      if (event.error === 'aborted' && cancelledRef.current) {
        setInterim('')
        updatePhase('idle')
        return
      }

      const message = messageFor(event.error, messagesRef.current)
      errorRef.current = message
      setError(message)
      setInterim('')
      updatePhase('error')
    },
    [updatePhase],
  )

  const handleEnd = useCallback(() => {
    setInterim('')

    if (errorRef.current) {
      updatePhase('error')
      return
    }

    if (cancelledRef.current) {
      updatePhase('idle')
      return
    }

    if (!heardRef.current) {
      const message = messagesRef.current.noSpeech
      errorRef.current = message
      setError(message)
      updatePhase('error')
      return
    }

    updatePhase('idle')
  }, [updatePhase])

  const ensureRecognition = useCallback((): SpeechRecognitionLike | null => {
    if (recognitionRef.current) return recognitionRef.current

    const Ctor = getSpeechRecognition()
    if (!Ctor) return null

    const recognition = new Ctor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognition.lang = languageRef.current
    recognition.onstart = () => {
      errorRef.current = null
      setError(null)
      updatePhase('listening')
    }
    recognition.onresult = handleResult
    recognition.onerror = handleError
    recognition.onend = handleEnd
    recognitionRef.current = recognition
    return recognition
  }, [handleEnd, handleError, handleResult, updatePhase])

  const start = useCallback(() => {
    if (phaseRef.current === 'listening' || phaseRef.current === 'processing') return

    const recognition = ensureRecognition()
    if (!recognition) {
      const message = messagesRef.current.unsupported
      errorRef.current = message
      setError(message)
      updatePhase('error')
      return
    }

    errorRef.current = null
    setError(null)
    setInterim('')
    cancelledRef.current = false
    heardRef.current = false
    recognition.lang = languageRef.current

    try {
      recognition.start()
      updatePhase('listening')
    } catch {
      const message = messagesRef.current.startFailed
      errorRef.current = message
      setError(message)
      updatePhase('error')
    }
  }, [ensureRecognition, updatePhase])

  const stop = useCallback(() => {
    if (phaseRef.current !== 'listening') return
    updatePhase('processing')

    const recognition = recognitionRef.current
    if (!recognition) {
      updatePhase('idle')
      return
    }

    try {
      recognition.stop()
    } catch {
      updatePhase('idle')
    }
  }, [updatePhase])

  const cancel = useCallback(() => {
    if (phaseRef.current !== 'listening' && phaseRef.current !== 'processing') return

    cancelledRef.current = true
    const recognition = recognitionRef.current
    if (recognition) {
      try {
        recognition.abort()
      } catch {
        // The engine already stopped.
      }
    }
    setInterim('')
    errorRef.current = null
    setError(null)
    updatePhase('idle')
  }, [updatePhase])

  const clearError = useCallback(() => {
    errorRef.current = null
    setError(null)
    if (phaseRef.current === 'error') updatePhase('idle')
  }, [updatePhase])

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current
      if (!recognition) return
      recognition.onstart = null
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      try {
        recognition.abort()
      } catch {
        // The engine already stopped.
      }
      recognitionRef.current = null
    }
  }, [])

  return {
    supported,
    phase,
    interim,
    error,
    listening: phase === 'listening',
    processing: phase === 'processing',
    start,
    stop,
    cancel,
    clearError,
  }
}
