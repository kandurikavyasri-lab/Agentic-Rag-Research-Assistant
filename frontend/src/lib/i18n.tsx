import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export const LANGUAGES = [
  { code: 'en-US', name: 'English', nativeName: 'English' },
  { code: 'te-IN', name: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'kn-IN', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
] as const

export type LanguageCode = (typeof LANGUAGES)[number]['code']

const STORAGE_KEY = 'agent-rag-language'
const DEFAULT_LANGUAGE: LanguageCode = 'en-US'

const en = {
  appTagline: 'AI Research Assistant',
  overview: 'Overview',
  demo: 'Demo',
  live: 'Live',
  newChat: 'New chat',
  newConversation: 'New conversation',
  uploadDocuments: 'Upload documents',
  documentLibrary: 'Document library',
  documents: 'Documents',
  history: 'History',
  workspace: 'Workspace',
  close: 'Close',
  language: 'Language',
  languageSettings: 'Language settings',
  settings: 'Settings',
  askYourDocuments: 'Ask your documents',
  askPlaceholder: 'Ask across your documents…',
  uploadPlaceholder: 'Upload a document to start asking…',
  askAnyPlaceholder: 'Ask anything — upload a document for cited answers…',
  send: 'Send question',
  startVoiceInput: 'Start voice input',
  cancelSpeechProcessing: 'Cancel speech processing',
  listening: 'Listening…',
  listeningHint: 'Listening… speak now, then press Stop.',
  stopRecording: 'Stop listening',
  processing: 'Processing speech…',
  cancel: 'Cancel',
  tryAgain: 'Try again',
  dismiss: 'Dismiss',
  sources: 'Sources',
  errorMessages: 'Error messages',
  sourcesAndCitations: 'Sources and citations',
  openPage: 'Open page',
  agentTrace: 'Agent trace',
  working: 'Working',
  thinking: 'Thinking',
  demoBanner:
    'Demo mode — local embeddings + extractive answers. Add a free Gemini key to backend/.env for LLM synthesis, multilingual answers and multi-round agent search.',
  heroEyebrow: 'Agentic RAG · page-level citations',
  heroLine1: 'Ask across your',
  heroLine2: 'entire library.',
  heroBody:
    'Upload papers and reports. The agent plans the search, reads across documents, fills its own gaps, and answers with citations you can open at the exact page.',
  stepUploadTitle: 'Upload',
  stepUploadDesc: 'PDF, TXT or Markdown',
  stepSearchTitle: 'Agent searches',
  stepSearchDesc: 'Hybrid vector + keyword',
  stepVerifyTitle: 'Verify',
  stepVerifyDesc: 'Every claim cited by page',
  tryAsking: 'Try asking',
  sampleFindings: 'What are the main findings across these papers?',
  sampleMethods: 'Compare the methodologies used in each document.',
  sampleLimitations: 'What limitations do the authors report?',
  addFirstDocument: 'Add your first document',
  addFirstDocumentHint: 'A paper, a report, a thesis — anything with selectable text.',
  normalChatHint: 'Or just ask below to chat normally — upload when you want cited answers.',
  loadingConversation: 'Loading conversation…',
  noDocumentsTitle: 'Your index is empty.',
  noDocumentsHint: 'Upload a paper to begin.',
  selectableText: 'Selectable-text PDFs work best. Scanned PDFs need OCR.',
  dropPdfs: 'Drop PDFs here',
  or: 'or',
  browseFiles: 'browse files',
  uploadFormats: 'PDF · TXT · MD · 32 MB',
  uploadingFiles: 'Uploading {count} file(s)…',
  indexingFiles: 'Extracting, embedding and indexing…',
  dismissUploadErrors: 'Dismiss upload errors',
  removeDocument: 'Remove document',
  viewDocument: 'View {name}',
  indexed: 'Indexed',
  chunksIndexed: '{count} chunks indexed',
  hybridSearch: 'hybrid search',
  scannedPages: '{count} scanned page(s) skipped — run OCR to index.',
  noConversations: 'No conversations yet.',
  askToStart: 'Ask a question to start one.',
  messagesCount: '{count} messages',
  stepsCount: '{count} steps',
  renameConversation: 'Rename conversation',
  deleteConversation: 'Delete conversation',
  document: 'Document',
  loading: 'Loading…',
  openOriginal: 'Open original',
  deleteDocument: 'Delete document',
  indexedPages: 'Indexed pages · {count}',
  loadingDocumentIndex: 'Loading document index…',
  noIndexedText: 'No indexed text found. This document may need OCR.',
  page: 'Page {page}',
  plainTextSource: 'Plain-text source',
  newTab: 'New tab',
  citedPassage: 'Cited passage',
  fullSource: 'Full source',
  loadingOriginalText: 'Loading the original text…',
  originalUnavailable: 'The original file is unavailable.',
  enterToSend: 'Enter to send · Shift + Enter for a new line',
  enterToSendMic:
    'Enter to send · Shift + Enter for a new line · Mic adds text you can edit',
  verifyClaims: 'Verify important claims against the cited page.',
  docsChunks: '{docs} docs · {chunks} chunks',
  docsCount: '{count} docs',
  docsCountOne: '{count} doc',
  pagesCount: '{count} pages',
  pagesCountOne: '{count} page',
  chunksCount: '{count} chunks',
  chunksCountOne: '{count} chunk',
  messagesCountOne: '{count} message',
  stepsCountOne: '{count} step',
  chunksIndexedOne: '{count} chunk indexed',
  toggleSidebar: 'Toggle workspace sidebar',
  closeSidebar: 'Close workspace sidebar',
  speechUnsupported:
    'Voice input is not supported in this browser. You can still type your question.',
  speechDenied:
    'Microphone access was denied. Allow microphone access in your browser settings and try again.',
  speechAudioCapture:
    'No microphone was found. Check that a microphone is connected and available.',
  speechNoSpeech: 'No speech was detected. Try again and speak clearly into the microphone.',
  speechNetwork:
    'Speech recognition could not reach the browser speech service. Check your connection and try again.',
  speechLanguageUnsupported:
    'The selected language is not supported by this browser. Try another language or type instead.',
  speechAborted: 'Voice input was cancelled.',
  speechUnexpected:
    'Speech recognition stopped unexpectedly. Try again or type your question instead.',
  speechStartFailed:
    'Voice input could not start. Check microphone permission and try again.',
} as const

export type TranslationKey = keyof typeof en
type Dictionary = Partial<Record<TranslationKey, string>>

const translations: Record<LanguageCode, Dictionary> = {
  'en-US': en,
  'te-IN': {
    appTagline: 'AI పరిశోధన సహాయకుడు',
    overview: 'అవలోకనం',
    demo: 'డెమో',
    live: 'లైవ్',
    newChat: 'కొత్త చాట్',
    newConversation: 'కొత్త సంభాషణ',
    uploadDocuments: 'పత్రాలను అప్‌లోడ్ చేయండి',
    documentLibrary: 'పత్రాల లైబ్రరీ',
    documents: 'పత్రాలు',
    history: 'చరిత్ర',
    workspace: 'వర్క్‌స్పేస్',
    close: 'మూసివేయండి',
    language: 'భాష',
    languageSettings: 'భాషా సెట్టింగ్‌లు',
    settings: 'సెట్టింగ్‌లు',
    askYourDocuments: 'మీ పత్రాలను అడగండి',
    askPlaceholder: 'మీ పత్రాల గురించి అడగండి…',
    uploadPlaceholder: 'అడగడం ప్రారంభించడానికి పత్రాన్ని అప్‌లోడ్ చేయండి…',
    askAnyPlaceholder: 'ఏదైనా అడగండి — ఉల్లేఖనాల కోసం పత్రాన్ని అప్\u200cలోడ్ చేయండి…',
    normalChatHint: 'లేదా సాధారణంగా చాట్ చేయడానికి కింద అడగండి — ఉల్లేఖనాలు కావాల్సినప్పుడు పత్రాన్ని అప్\u200cలోడ్ చేయండి.',
    send: 'ప్రశ్న పంపండి',
    startVoiceInput: 'వాయిస్ ఇన్‌పుట్ ప్రారంభించండి',
    cancelSpeechProcessing: 'స్పీచ్ ప్రాసెసింగ్ రద్దు చేయండి',
    listening: 'వినిపిస్తోంది…',
    listeningHint: 'వినిపిస్తోంది… ఇప్పుడు మాట్లాడండి, ఆపై ఆపండి నొక్కండి.',
    stopRecording: 'వినడం ఆపండి',
    processing: 'స్పీచ్ ప్రాసెస్ అవుతోంది…',
    cancel: 'రద్దు చేయండి',
    tryAgain: 'మళ్లీ ప్రయత్నించండి',
    dismiss: 'తీసివేయండి',
    sources: 'మూలాలు',
    errorMessages: 'లోపాల సందేశాలు',
    sourcesAndCitations: 'మూలాలు మరియు ఉల్లేఖనాలు',
    openPage: 'పేజీ తెరవండి',
    agentTrace: 'ఏజెంట్ ట్రేస్',
    working: 'పని చేస్తోంది',
    thinking: 'ఆలోచిస్తోంది',
    demoBanner:
      'డెమో మోడ్ — స్థానిక ఎంబెడ్డింగ్‌లు + సారాంశ ఆధారిత సమాధానాలు. LLM సమాధానాలు, బహుభాషా సమాధానాలు మరియు బహుళ-రౌండ్ ఏజెంట్ శోధన కోసం backend/.envలో ఉచిత Gemini కీ జోడించండి.',
    tryAsking: 'ఇలా అడగండి',
    heroEyebrow: 'ఏజెంటిక్ RAG · పేజీ-స్థాయి ఉల్లేఖనాలు',
    heroLine1: 'మీ మొత్తం లైబ్రరీ',
    heroLine2: 'అంతటా అడగండి.',
    heroBody:
      'పేపర్లు మరియు నివేదికలను అప్‌లోడ్ చేయండి. ఏజెంట్ శోధనను ప్రణాళిక చేస్తుంది, పత్రాల అంతటా చదువుతుంది, తన లోపాలను నింపుకుంటుంది మరియు మీరు ఖచ్చితమైన పేజీని తెరవగల ఉల్లేఖనాలతో సమాధానం ఇస్తుంది.',
    stepUploadTitle: 'అప్‌లోడ్',
    stepUploadDesc: 'PDF, TXT లేదా Markdown',
    stepSearchTitle: 'ఏజెంట్ శోధిస్తుంది',
    stepSearchDesc: 'హైబ్రిడ్ వెక్టర్ + కీవర్డ్',
    stepVerifyTitle: 'ధృవీకరించండి',
    stepVerifyDesc: 'ప్రతి వాదన పేజీ ద్వారా ఉల్లేఖించబడుతుంది',
    sampleFindings: 'ఈ పేపర్లలో ప్రధాన ఫలితాలు ఏమిటి?',
    sampleMethods: 'ప్రతి పత్రంలో ఉపయోగించిన పద్ధతులను పోల్చండి.',
    sampleLimitations: 'రచయితలు ఏ పరిమితులను నివేదిస్తున్నారు?',
    addFirstDocument: 'మీ మొదటి పత్రాన్ని జోడించండి',
    addFirstDocumentHint: 'ఒక పేపర్, నివేదిక, థీసిస్ — ఎంచుకోగలిగే టెక్స్ట్ ఉన్న ఏదైనా.',
    loadingConversation: 'సంభాషణ లోడ్ అవుతోంది…',
    noDocumentsTitle: 'మీ ఇండెక్స్ ఖాళీగా ఉంది.',
    noDocumentsHint: 'ప్రారంభించడానికి ఒక పేపర్‌ను అప్‌లోడ్ చేయండి.',
    selectableText:
      'ఎంచుకోగలిగే టెక్స్ట్ ఉన్న PDFలు బాగా పనిచేస్తాయి. స్కాన్ చేసిన PDFలకు OCR అవసరం.',
    dropPdfs: 'PDFలను ఇక్కడ వదలండి',
    or: 'లేదా',
    browseFiles: 'ఫైళ్లను బ్రౌజ్ చేయండి',
    uploadFormats: 'PDF · TXT · MD · 32 MB',
    uploadingFiles: '{count} ఫైల్(లు) అప్‌లోడ్ అవుతున్నాయి…',
    indexingFiles: 'వెలికితీసి, ఎంబెడ్ చేసి, ఇండెక్స్ చేస్తోంది…',
    dismissUploadErrors: 'అప్‌లోడ్ లోపాలను తీసివేయండి',
    removeDocument: 'పత్రాన్ని తొలగించండి',
    viewDocument: '{name} చూడండి',
    indexed: 'ఇండెక్స్ చేయబడింది',
    chunksIndexed: '{count} చంక్‌లు ఇండెక్స్ చేయబడ్డాయి',
    hybridSearch: 'హైబ్రిడ్ శోధన',
    scannedPages: '{count} స్కాన్ చేసిన పేజీ(లు) దాటవేయబడ్డాయి — ఇండెక్స్ చేయడానికి OCR అవసరం.',
    noConversations: 'ఇంకా సంభాషణలు లేవు.',
    askToStart: 'ప్రారంభించడానికి ఒక ప్రశ్న అడగండి.',
    messagesCount: '{count} సందేశాలు',
    stepsCount: '{count} దశలు',
    renameConversation: 'సంభాషణ పేరు మార్చండి',
    deleteConversation: 'సంభాషణను తొలగించండి',
    document: 'పత్రం',
    loading: 'లోడ్ అవుతోంది…',
    openOriginal: 'అసలైనది తెరవండి',
    deleteDocument: 'పత్రాన్ని తొలగించండి',
    indexedPages: 'ఇండెక్స్ చేసిన పేజీలు · {count}',
    loadingDocumentIndex: 'పత్రం ఇండెక్స్ లోడ్ అవుతోంది…',
    noIndexedText:
      'ఇండెక్స్ చేసిన టెక్స్ట్ కనుగొనబడలేదు. ఈ పత్రానికి OCR అవసరం కావచ్చు.',
    page: 'పేజీ {page}',
    plainTextSource: 'సాధారణ టెక్స్ట్ మూలం',
    newTab: 'కొత్త ట్యాబ్',
    citedPassage: 'ఉల్లేఖించిన భాగం',
    fullSource: 'పూర్తి మూలం',
    loadingOriginalText: 'అసలైన టెక్స్ట్ లోడ్ అవుతోంది…',
    originalUnavailable: 'అసలైన ఫైల్ అందుబాటులో లేదు.',
    enterToSend: 'పంపడానికి Enter · కొత్త లైన్ కోసం Shift + Enter',
    enterToSendMic:
      'పంపడానికి Enter · కొత్త లైన్ కోసం Shift + Enter · మైక్ మీరు సవరించగల టెక్స్ట్‌ను జోడిస్తుంది',
    verifyClaims: 'ముఖ్యమైన విషయాలను ఉల్లేఖించిన పేజీతో సరిచూసుకోండి.',
    docsChunks: '{docs} పత్రాలు · {chunks} చంక్‌లు',
    docsCount: '{count} పత్రాలు',
    docsCountOne: '{count} పత్రం',
    pagesCount: '{count} పేజీలు',
    pagesCountOne: '{count} పేజీ',
    chunksCount: '{count} చంక్‌లు',
    chunksCountOne: '{count} చంక్',
    messagesCountOne: '{count} సందేశం',
    stepsCountOne: '{count} దశ',
    chunksIndexedOne: '{count} చంక్ ఇండెక్స్ చేయబడింది',
    toggleSidebar: 'వర్క్‌స్పేస్ సైడ్‌బార్‌ను టోగుల్ చేయండి',
    closeSidebar: 'వర్క్‌స్పేస్ సైడ్‌బార్‌ను మూసివేయండి',
    speechUnsupported:
      'ఈ బ్రౌజర్‌లో వాయిస్ ఇన్‌పుట్ మద్దతు లేదు. మీరు మీ ప్రశ్నను టైప్ చేయవచ్చు.',
    speechDenied:
      'మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. బ్రౌజర్ సెట్టింగ్‌లలో మైక్రోఫోన్ అనుమతి ఇచ్చి మళ్లీ ప్రయత్నించండి.',
    speechAudioCapture:
      'మైక్రోఫోన్ కనుగొనబడలేదు. మైక్రోఫోన్ కనెక్ట్ అయి ఉందో లేదో తనిఖీ చేయండి.',
    speechNoSpeech: 'మాట వినిపించలేదు. మళ్లీ ప్రయత్నించి స్పష్టంగా మాట్లాడండి.',
    speechNetwork:
      'స్పీచ్ సేవను చేరుకోలేకపోయింది. మీ కనెక్షన్‌ను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.',
    speechLanguageUnsupported:
      'ఎంచుకున్న భాష ఈ బ్రౌజర్‌కు మద్దతు లేదు. మరో భాషను ప్రయత్నించండి లేదా టైప్ చేయండి.',
    speechAborted: 'వాయిస్ ఇన్‌పుట్ రద్దు చేయబడింది.',
    speechUnexpected:
      'స్పీచ్ రికగ్నిషన్ ఆశించని విధంగా ఆగిపోయింది. మళ్లీ ప్రయత్నించండి లేదా టైప్ చేయండి.',
    speechStartFailed:
      'వాయిస్ ఇన్‌పుట్ ప్రారంభం కాలేదు. మైక్రోఫోన్ అనుమతిని తనిఖీ చేయండి.',
  },
  'hi-IN': {
    appTagline: 'AI शोध सहायक',
    overview: 'अवलोकन',
    demo: 'डेमो',
    live: 'लाइव',
    newChat: 'नई चैट',
    newConversation: 'नई बातचीत',
    uploadDocuments: 'दस्तावेज़ अपलोड करें',
    documentLibrary: 'दस्तावेज़ लाइब्रेरी',
    documents: 'दस्तावेज़',
    history: 'इतिहास',
    workspace: 'कार्यस्थान',
    close: 'बंद करें',
    language: 'भाषा',
    languageSettings: 'भाषा सेटिंग्स',
    settings: 'सेटिंग्स',
    askYourDocuments: 'अपने दस्तावेज़ों से पूछें',
    askPlaceholder: 'अपने दस्तावेज़ों के बारे में पूछें…',
    uploadPlaceholder: 'पूछना शुरू करने के लिए दस्तावेज़ अपलोड करें…',
    askAnyPlaceholder: 'कुछ भी पूछें — उद्धरण चाहिए तो दस्तावेज़ अपलोड करें…',
    normalChatHint: 'या सामान्य चैट के लिए नीचे पूछें — उद्धरण चाहिए तो दस्तावेज़ अपलोड करें।',
    send: 'प्रश्न भेजें',
    startVoiceInput: 'वॉइस इनपुट शुरू करें',
    cancelSpeechProcessing: 'भाषण प्रसंस्करण रद्द करें',
    listening: 'सुन रहा है…',
    listeningHint: 'सुन रहा है… अब बोलें, फिर रोकें दबाएँ।',
    stopRecording: 'सुनना रोकें',
    processing: 'भाषण संसाधित हो रहा है…',
    cancel: 'रद्द करें',
    tryAgain: 'फिर प्रयास करें',
    dismiss: 'खारिज करें',
    sources: 'स्रोत',
    errorMessages: 'त्रुटि संदेश',
    sourcesAndCitations: 'स्रोत और उद्धरण',
    openPage: 'पृष्ठ खोलें',
    agentTrace: 'एजेंट ट्रेस',
    working: 'काम कर रहा है',
    thinking: 'सोच रहा है',
    demoBanner:
      'डेमो मोड — स्थानीय एम्बेडिंग + सार-आधारित उत्तर। LLM उत्तर, बहुभाषी उत्तर और बहु-चरणीय एजेंट खोज के लिए backend/.env में मुफ्त Gemini की जोड़ें।',
    tryAsking: 'यह पूछकर देखें',
    heroEyebrow: 'एजेंटिक RAG · पृष्ठ-स्तरीय उद्धरण',
    heroLine1: 'अपनी पूरी लाइब्रेरी में',
    heroLine2: 'पूछें।',
    heroBody:
      'पेपर और रिपोर्ट अपलोड करें। एजेंट खोज की योजना बनाता है, दस्तावेज़ों में पढ़ता है, अपनी कमियाँ भरता है, और ऐसे उद्धरणों के साथ उत्तर देता है जिन्हें आप सटीक पृष्ठ पर खोल सकते हैं।',
    stepUploadTitle: 'अपलोड',
    stepUploadDesc: 'PDF, TXT या Markdown',
    stepSearchTitle: 'एजेंट खोजता है',
    stepSearchDesc: 'हाइब्रिड वेक्टर + कीवर्ड',
    stepVerifyTitle: 'सत्यापित करें',
    stepVerifyDesc: 'हर दावा पृष्ठ द्वारा उद्धृत',
    sampleFindings: 'इन पेपरों में मुख्य निष्कर्ष क्या हैं?',
    sampleMethods: 'प्रत्येक दस्तावेज़ में उपयोग की गई विधियों की तुलना करें।',
    sampleLimitations: 'लेखक किन सीमाओं की रिपोर्ट करते हैं?',
    addFirstDocument: 'अपना पहला दस्तावेज़ जोड़ें',
    addFirstDocumentHint: 'एक पेपर, रिपोर्ट, थीसिस — चुने जा सकने वाले टेक्स्ट वाला कोई भी।',
    loadingConversation: 'बातचीत लोड हो रही है…',
    noDocumentsTitle: 'आपका इंडेक्स खाली है।',
    noDocumentsHint: 'शुरू करने के लिए एक पेपर अपलोड करें।',
    selectableText:
      'चुने जा सकने वाले टेक्स्ट वाले PDF सबसे अच्छे काम करते हैं। स्कैन किए गए PDF को OCR चाहिए।',
    dropPdfs: 'PDF यहाँ छोड़ें',
    or: 'या',
    browseFiles: 'फ़ाइलें ब्राउज़ करें',
    uploadFormats: 'PDF · TXT · MD · 32 MB',
    uploadingFiles: '{count} फ़ाइल(ें) अपलोड हो रही हैं…',
    indexingFiles: 'निकाला, एम्बेड और इंडेक्स किया जा रहा है…',
    dismissUploadErrors: 'अपलोड त्रुटियाँ खारिज करें',
    removeDocument: 'दस्तावेज़ हटाएँ',
    viewDocument: '{name} देखें',
    indexed: 'इंडेक्स किया गया',
    chunksIndexed: '{count} चंक इंडेक्स किए गए',
    hybridSearch: 'हाइब्रिड खोज',
    scannedPages: '{count} स्कैन किए गए पृष्ठ छोड़े गए — इंडेक्स करने के लिए OCR चलाएँ।',
    noConversations: 'अभी कोई बातचीत नहीं।',
    askToStart: 'शुरू करने के लिए एक प्रश्न पूछें।',
    messagesCount: '{count} संदेश',
    stepsCount: '{count} चरण',
    renameConversation: 'बातचीत का नाम बदलें',
    deleteConversation: 'बातचीत हटाएँ',
    document: 'दस्तावेज़',
    loading: 'लोड हो रहा है…',
    openOriginal: 'मूल खोलें',
    deleteDocument: 'दस्तावेज़ हटाएँ',
    indexedPages: 'इंडेक्स किए गए पृष्ठ · {count}',
    loadingDocumentIndex: 'दस्तावेज़ इंडेक्स लोड हो रहा है…',
    noIndexedText:
      'कोई इंडेक्स किया गया टेक्स्ट नहीं मिला। इस दस्तावेज़ को OCR चाहिए हो सकता है।',
    page: 'पृष्ठ {page}',
    plainTextSource: 'सादा टेक्स्ट स्रोत',
    newTab: 'नया टैब',
    citedPassage: 'उद्धृत अंश',
    fullSource: 'पूरा स्रोत',
    loadingOriginalText: 'मूल टेक्स्ट लोड हो रहा है…',
    originalUnavailable: 'मूल फ़ाइल उपलब्ध नहीं है।',
    enterToSend: 'भेजने के लिए Enter · नई पंक्ति के लिए Shift + Enter',
    enterToSendMic:
      'भेजने के लिए Enter · नई पंक्ति के लिए Shift + Enter · माइक संपादन योग्य टेक्स्ट जोड़ता है',
    verifyClaims: 'महत्वपूर्ण दावों को उद्धृत पृष्ठ से जाँचें।',
    docsChunks: '{docs} दस्तावेज़ · {chunks} चंक',
    docsCount: '{count} दस्तावेज़',
    docsCountOne: '{count} दस्तावेज़',
    pagesCount: '{count} पृष्ठ',
    pagesCountOne: '{count} पृष्ठ',
    chunksCount: '{count} चंक',
    chunksCountOne: '{count} चंक',
    messagesCountOne: '{count} संदेश',
    stepsCountOne: '{count} चरण',
    chunksIndexedOne: '{count} चंक इंडेक्स किया गया',
    toggleSidebar: 'कार्यस्थान साइडबार टॉगल करें',
    closeSidebar: 'कार्यस्थान साइडबार बंद करें',
    speechUnsupported:
      'इस ब्राउज़र में वॉइस इनपुट समर्थित नहीं है। आप अपना प्रश्न टाइप कर सकते हैं।',
    speechDenied:
      'माइक्रोफ़ोन अनुमति अस्वीकृत हुई। ब्राउज़र सेटिंग्स में माइक्रोफ़ोन अनुमति दें और फिर प्रयास करें।',
    speechAudioCapture:
      'कोई माइक्रोफ़ोन नहीं मिला। जाँचें कि माइक्रोफ़ोन जुड़ा और उपलब्ध है।',
    speechNoSpeech: 'कोई आवाज़ नहीं सुनाई दी। फिर प्रयास करें और स्पष्ट बोलें।',
    speechNetwork:
      'भाषण सेवा तक नहीं पहुँच सका। कनेक्शन जाँचें और फिर प्रयास करें।',
    speechLanguageUnsupported:
      'चुनी गई भाषा इस ब्राउज़र में समर्थित नहीं है। दूसरी भाषा आज़माएँ या टाइप करें।',
    speechAborted: 'वॉइस इनपुट रद्द किया गया।',
    speechUnexpected:
      'भाषण पहचान अचानक रुक गई। फिर प्रयास करें या अपना प्रश्न टाइप करें।',
    speechStartFailed:
      'वॉइस इनपुट शुरू नहीं हो सका। माइक्रोफ़ोन अनुमति जाँचें और फिर प्रयास करें।',
  },
  'ta-IN': {
    appTagline: 'AI ஆய்வ உதவியாளர்',
    overview: 'மேலோட்டம்',
    demo: 'டெமோ',
    live: 'நேரலை',
    newChat: 'புதிய அரட்டை',
    newConversation: 'புதிய உரையாடல்',
    uploadDocuments: 'ஆவணங்களைப் பதிவேற்று',
    documentLibrary: 'ஆவண நூலகம்',
    documents: 'ஆவணங்கள்',
    history: 'வரலாறு',
    workspace: 'பணியிடம்',
    close: 'மூடு',
    language: 'மொழி',
    languageSettings: 'மொழி அமைப்புகள்',
    settings: 'அமைப்புகள்',
    askYourDocuments: 'உங்கள் ஆவணங்களிடம் கேளுங்கள்',
    askPlaceholder: 'உங்கள் ஆவணங்களைப் பற்றி கேளுங்கள்…',
    uploadPlaceholder: 'கேட்கத் தொடங்க ஆவணத்தைப் பதிவேற்று…',
    askAnyPlaceholder: 'ஏதேனும் கேளுங்கள் — மேற்கோள்கள் தேவைப்பட்டால் ஆவணத்தைப் பதிவேற்றுங்கள்…',
    normalChatHint: 'இல்லையெனில் சாதாரண உரையாடலுக்கு கீழே கேளுங்கள் — மேற்கோள்கள் வேண்டும்போது ஆவணத்தைப் பதிவேற்றுங்கள்.',
    send: 'கேள்வியை அனுப்பு',
    startVoiceInput: 'குரல் உள்ளீட்டைத் தொடங்கு',
    cancelSpeechProcessing: 'பேச்சு செயலாக்கத்தை ரத்து செய்',
    listening: 'கேட்டுக்கொண்டிருக்கிறது…',
    listeningHint: 'கேட்டுக்கொண்டிருக்கிறது… இப்போது பேசுங்கள், பிறகு நிறுத்து அழுத்துங்கள்.',
    stopRecording: 'கேட்பதை நிறுத்து',
    processing: 'பேச்சு செயலாக்கப்படுகிறது…',
    cancel: 'ரத்து செய்',
    tryAgain: 'மீண்டும் முயற்சி',
    dismiss: 'நிராகரி',
    sources: 'ஆதாரங்கள்',
    errorMessages: 'பிழை செய்திகள்',
    sourcesAndCitations: 'ஆதாரங்கள் மற்றும் மேற்கோள்கள்',
    openPage: 'பக்கத்தைத் திற',
    agentTrace: 'முகவர் தடம்',
    working: 'செயல்படுகிறது',
    thinking: 'சிந்திக்கிறது',
    demoBanner:
      'டெமோ முறை — உள்ளூர் எம்பெடிங்குகள் + சாராம்ச அடிப்படையிலான பதில்கள். LLM பதில்கள், பல்மொழி பதில்கள் மற்றும் பல சுற்று முகவர் தேடலுக்கு backend/.env இல் இலவச Gemini விசையைச் சேர்க்கவும்.',
    tryAsking: 'இவற்றைக் கேளுங்கள்',
    heroEyebrow: 'ஏஜென்டிக் RAG · பக்க அளவிலான மேற்கோள்கள்',
    heroLine1: 'உங்கள் முழு நூலகத்திலும்',
    heroLine2: 'கேளுங்கள்.',
    heroBody:
      'கட்டுரைகள் மற்றும் அறிக்கைகளைப் பதிவேற்றுங்கள். முகவர் தேடலைத் திட்டமிடுகிறது, ஆவணங்கள் முழுவதும் படிக்கிறது, தன் இடைவெளிகளை நிரப்புகிறது, மேலும் நீங்கள் சரியான பக்கத்தில் திறக்கக்கூடிய மேற்கோள்களுடன் பதிலளிக்கிறது.',
    stepUploadTitle: 'பதிவேற்று',
    stepUploadDesc: 'PDF, TXT அல்லது Markdown',
    stepSearchTitle: 'முகவர் தேடுகிறது',
    stepSearchDesc: 'கலப்பு வெக்டர் + முக்கியச்சொல்',
    stepVerifyTitle: 'சரிபார்',
    stepVerifyDesc: 'ஒவ்வொரு கூற்றும் பக்கத்தால் மேற்கோள்',
    sampleFindings: 'இந்தக் கட்டுரைகளில் முக்கிய கண்டுபிடிப்புகள் என்ன?',
    sampleMethods: 'ஒவ்வொரு ஆவணத்திலும் பயன்படுத்தப்பட்ட முறைகளை ஒப்பிடுங்கள்.',
    sampleLimitations: 'ஆசிரியர்கள் குறிப்பிடும் வரம்புகள் என்ன?',
    addFirstDocument: 'உங்கள் முதல் ஆவணத்தைச் சேர்',
    addFirstDocumentHint:
      'ஒரு கட்டுரை, அறிக்கை, ஆய்வு — தேர்ந்தெடுக்கக்கூடிய உரையுள்ள எதுவும்.',
    loadingConversation: 'உரையாடல் ஏற்றப்படுகிறது…',
    noDocumentsTitle: 'உங்கள் குறியீடு காலியாக உள்ளது.',
    noDocumentsHint: 'தொடங்க ஒரு கட்டுரையைப் பதிவேற்றுங்கள்.',
    selectableText:
      'தேர்ந்தெடுக்கக்கூடிய உரையுள்ள PDFகள் சிறந்தது. ஸ்கேன் செய்த PDFகளுக்கு OCR தேவை.',
    dropPdfs: 'PDFகளை இங்கே இடுங்கள்',
    or: 'அல்லது',
    browseFiles: 'கோப்புகளை உலாவு',
    uploadFormats: 'PDF · TXT · MD · 32 MB',
    uploadingFiles: '{count} கோப்பு(கள்) பதிவேற்றப்படுகின்றன…',
    indexingFiles: 'பிரித்தெடுத்து, உட்பொதித்து, குறியிடப்படுகிறது…',
    dismissUploadErrors: 'பதிவேற்றப் பிழைகளை நிராகரி',
    removeDocument: 'ஆவணத்தை நீக்கு',
    viewDocument: '{name} பார்',
    indexed: 'குறியிடப்பட்டது',
    chunksIndexed: '{count} துண்டுகள் குறியிடப்பட்டன',
    hybridSearch: 'கலப்புத் தேடல்',
    scannedPages: '{count} ஸ்கேன் பக்கங்கள் தவிர்க்கப்பட்டன — குறியிட OCR இயக்கவும்.',
    noConversations: 'இன்னும் உரையாடல்கள் இல்லை.',
    askToStart: 'தொடங்க ஒரு கேள்வியைக் கேளுங்கள்.',
    messagesCount: '{count} செய்திகள்',
    stepsCount: '{count} படிகள்',
    renameConversation: 'உரையாடலை மறுபெயரிடு',
    deleteConversation: 'உரையாடலை நீக்கு',
    document: 'ஆவணம்',
    loading: 'ஏற்றப்படுகிறது…',
    openOriginal: 'மூலத்தைத் திற',
    deleteDocument: 'ஆவணத்தை நீக்கு',
    indexedPages: 'குறியிடப்பட்ட பக்கங்கள் · {count}',
    loadingDocumentIndex: 'ஆவணக் குறியீடு ஏற்றப்படுகிறது…',
    noIndexedText:
      'குறியிடப்பட்ட உரை இல்லை. இந்த ஆவணத்திற்கு OCR தேவைப்படலாம்.',
    page: 'பக்கம் {page}',
    plainTextSource: 'எளிய உரை ஆதாரம்',
    newTab: 'புதிய தாவல்',
    citedPassage: 'மேற்கோள் பகுதி',
    fullSource: 'முழு ஆதாரம்',
    loadingOriginalText: 'மூல உரை ஏற்றப்படுகிறது…',
    originalUnavailable: 'மூலக் கோப்பு கிடைக்கவில்லை.',
    enterToSend: 'அனுப்ப Enter · புதிய வரிக்கு Shift + Enter',
    enterToSendMic:
      'அனுப்ப Enter · புதிய வரிக்கு Shift + Enter · மைக் திருத்தக்கூடிய உரையைச் சேர்க்கும்',
    verifyClaims: 'முக்கியமான கூற்றுகளை மேற்கோள் பக்கத்துடன் சரிபார்க்கவும்.',
    docsChunks: '{docs} ஆவணங்கள் · {chunks} துண்டுகள்',
    docsCount: '{count} ஆவணங்கள்',
    docsCountOne: '{count} ஆவணம்',
    pagesCount: '{count} பக்கங்கள்',
    pagesCountOne: '{count} பக்கம்',
    chunksCount: '{count} துண்டுகள்',
    chunksCountOne: '{count} துண்டு',
    messagesCountOne: '{count} செய்தி',
    stepsCountOne: '{count} படி',
    chunksIndexedOne: '{count} துண்டு குறியிடப்பட்டது',
    toggleSidebar: 'பணியிடப் பக்கப்பட்டியை நிலைமாற்று',
    closeSidebar: 'பணியிடப் பக்கப்பட்டியை மூடு',
    speechUnsupported:
      'இந்த உலாவியில் குரல் உள்ளீடு ஆதரிக்கப்படவில்லை. உங்கள் கேள்வியை தட்டச்சு செய்யலாம்.',
    speechDenied:
      'மைக்ரோஃபோன் அனுமதி மறுக்கப்பட்டது. உலாவி அமைப்புகளில் அனுமதி வழங்கி மீண்டும் முயற்சிக்கவும்.',
    speechAudioCapture:
      'மைக்ரோஃபோன் கிடைக்கவில்லை. அது இணைக்கப்பட்டுள்ளதா எனச் சரிபார்க்கவும்.',
    speechNoSpeech: 'பேச்சு கேட்கவில்லை. மீண்டும் முயற்சித்து தெளிவாக பேசுங்கள்.',
    speechNetwork:
      'பேச்சுச் சேவையை அணுக முடியவில்லை. இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.',
    speechLanguageUnsupported:
      'தேர்ந்தெடுத்த மொழி இந்த உலாவியில் ஆதரிக்கப்படவில்லை. வேறு மொழியை முயற்சிக்கவும் அல்லது தட்டச்சு செய்யவும்.',
    speechAborted: 'குரல் உள்ளீடு ரத்து செய்யப்பட்டது.',
    speechUnexpected:
      'பேச்சு அங்கீகாரம் எதிர்பாராதவிதமாக நின்றது. மீண்டும் முயற்சிக்கவும் அல்லது தட்டச்சு செய்யவும்.',
    speechStartFailed:
      'குரல் உள்ளீட்டைத் தொடங்க முடியவில்லை. மைக்ரோஃபோன் அனுமதியைச் சரிபார்க்கவும்.',
  },
  'kn-IN': {
    appTagline: 'AI ಸಂಶೋಧನಾ ಸಹಾಯಕ',
    overview: 'ಅವಲೋಕನ',
    demo: 'ಡೆಮೊ',
    live: 'ಲೈವ್',
    newChat: 'ಹೊಸ ಚಾಟ್',
    newConversation: 'ಹೊಸ ಸಂಭಾಷಣೆ',
    uploadDocuments: 'ದಾಖಲೆಗಳನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ',
    documentLibrary: 'ದಾಖಲೆ ಗ್ರಂಥಾಲಯ',
    documents: 'ದಾಖಲೆಗಳು',
    history: 'ಇತಿಹಾಸ',
    workspace: 'ಕಾರ್ಯಕ್ಷೇತ್ರ',
    close: 'ಮುಚ್ಚಿ',
    language: 'ಭಾಷೆ',
    languageSettings: 'ಭಾಷಾ ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
    settings: 'ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
    askYourDocuments: 'ನಿಮ್ಮ ದಾಖಲೆಗಳನ್ನು ಕೇಳಿ',
    askPlaceholder: 'ನಿಮ್ಮ ದಾಖಲೆಗಳ ಬಗ್ಗೆ ಕೇಳಿ…',
    uploadPlaceholder: 'ಕೇಳಲು ಪ್ರಾರಂಭಿಸಲು ದಾಖಲೆಯನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ…',
    askAnyPlaceholder: 'ಏನಾದರೂ ಕೇಳಿ — ಉಲ್ಲೇಖಗಳಿಗಾಗಿ ದಾಖಲೆಯನ್ನು ಅಪ್\u200cಲೋಡ್ ಮಾಡಿ…',
    normalChatHint: 'ಅಥವಾ ಸಾಮಾನ್ಯ ಚಾಟ್\u200cಗಾಗಿ ಕೆಳಗೆ ಕೇಳಿ — ಉಲ್ಲೇಖಗಳು ಬೇಕಾದಾಗ ದಾಖಲೆಯನ್ನು ಅಪ್\u200cಲೋಡ್ ಮಾಡಿ.',
    send: 'ಪ್ರಶ್ನೆ ಕಳುಹಿಸಿ',
    startVoiceInput: 'ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಪ್ರಾರಂಭಿಸಿ',
    cancelSpeechProcessing: 'ಮಾತು ಪ್ರಕ್ರಿಯೆಯನ್ನು ರದ್ದುಮಾಡಿ',
    listening: 'ಆಲಿಸುತ್ತಿದೆ…',
    listeningHint: 'ಆಲಿಸುತ್ತಿದೆ… ಈಗ ಮಾತನಾಡಿ, ನಂತರ ನಿಲ್ಲಿಸಿ ಒತ್ತಿ.',
    stopRecording: 'ಆಲಿಸುವುದನ್ನು ನಿಲ್ಲಿಸಿ',
    processing: 'ಮಾತು ಪ್ರಕ್ರಿಯೆಯಾಗುತ್ತಿದೆ…',
    cancel: 'ರದ್ದುಮಾಡಿ',
    tryAgain: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
    dismiss: 'ವಜಾಗೊಳಿಸಿ',
    sources: 'ಮೂಲಗಳು',
    errorMessages: 'ದೋಷ ಸಂದೇಶಗಳು',
    sourcesAndCitations: 'ಮೂಲಗಳು ಮತ್ತು ಉಲ್ಲೇಖಗಳು',
    openPage: 'ಪುಟ ತೆರೆಯಿರಿ',
    agentTrace: 'ಏಜೆಂಟ್ ಜಾಡು',
    working: 'ಕೆಲಸ ಮಾಡುತ್ತಿದೆ',
    thinking: 'ಯೋಚಿಸುತ್ತಿದೆ',
    demoBanner:
      'ಡೆಮೊ ಮೋಡ್ — ಸ್ಥಳೀಯ ಎಂಬೆಡಿಂಗ್‌ಗಳು + ಸಾರಾಂಶ ಆಧಾರಿತ ಉತ್ತರಗಳು. LLM ಉತ್ತರಗಳು, ಬಹುಭಾಷಾ ಉತ್ತರಗಳು ಮತ್ತು ಬಹು-ಸುತ್ತಿನ ಏಜೆಂಟ್ ಹುಡುಕಾಟಕ್ಕಾಗಿ backend/.env ನಲ್ಲಿ ಉಚಿತ Gemini ಕೀ ಸೇರಿಸಿ.',
    tryAsking: 'ಇವನ್ನು ಕೇಳಿ',
    heroEyebrow: 'ಏಜೆಂಟಿಕ್ RAG · ಪುಟ-ಮಟ್ಟದ ಉಲ್ಲೇಖಗಳು',
    heroLine1: 'ನಿಮ್ಮ ಸಂಪೂರ್ಣ ಗ್ರಂಥಾಲಯದಲ್ಲಿ',
    heroLine2: 'ಕೇಳಿ.',
    heroBody:
      'ಪೇಪರ್‌ಗಳು ಮತ್ತು ವರದಿಗಳನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ. ಏಜೆಂಟ್ ಹುಡುಕಾಟವನ್ನು ಯೋಜಿಸುತ್ತದೆ, ದಾಖಲೆಗಳಾದ್ಯಂತ ಓದುತ್ತದೆ, ತನ್ನ ಕೊರತೆಗಳನ್ನು ತುಂಬುತ್ತದೆ ಮತ್ತು ನೀವು ನಿಖರ ಪುಟದಲ್ಲಿ ತೆರೆಯಬಹುದಾದ ಉಲ್ಲೇಖಗಳೊಂದಿಗೆ ಉತ್ತರಿಸುತ್ತದೆ.',
    stepUploadTitle: 'ಅಪ್‌ಲೋಡ್',
    stepUploadDesc: 'PDF, TXT ಅಥವಾ Markdown',
    stepSearchTitle: 'ಏಜೆಂಟ್ ಹುಡುಕುತ್ತದೆ',
    stepSearchDesc: 'ಹೈಬ್ರಿಡ್ ವೆಕ್ಟರ್ + ಕೀವರ್ಡ್',
    stepVerifyTitle: 'ಪರಿಶೀಲಿಸಿ',
    stepVerifyDesc: 'ಪ್ರತಿ ಹೇಳಿಕೆ ಪುಟದಿಂದ ಉಲ್ಲೇಖಿಸಲಾಗಿದೆ',
    sampleFindings: 'ಈ ಪೇಪರ್‌ಗಳಲ್ಲಿ ಮುಖ್ಯ ಸಂಶೋಧನೆಗಳು ಏನು?',
    sampleMethods: 'ಪ್ರತಿ ದಾಖಲೆಯಲ್ಲಿ ಬಳಸಿದ ವಿಧಾನಗಳನ್ನು ಹೋಲಿಸಿ.',
    sampleLimitations: 'ಲೇಖಕರು ಯಾವ ಮಿತಿಗಳನ್ನು ವರದಿ ಮಾಡುತ್ತಾರೆ?',
    addFirstDocument: 'ನಿಮ್ಮ ಮೊದಲ ದಾಖಲೆಯನ್ನು ಸೇರಿಸಿ',
    addFirstDocumentHint:
      'ಒಂದು ಪೇಪರ್, ವರದಿ, ಪ್ರಬಂಧ — ಆಯ್ಕೆ ಮಾಡಬಹುದಾದ ಪಠ್ಯವಿರುವ ಯಾವುದಾದರೂ.',
    loadingConversation: 'ಸಂಭಾಷಣೆ ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    noDocumentsTitle: 'ನಿಮ್ಮ ಸೂಚ್ಯಂಕ ಖಾಲಿಯಾಗಿದೆ.',
    noDocumentsHint: 'ಪ್ರಾರಂಭಿಸಲು ಒಂದು ಪೇಪರ್ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    selectableText:
      'ಆಯ್ಕೆ ಮಾಡಬಹುದಾದ ಪಠ್ಯವಿರುವ PDFಗಳು ಉತ್ತಮವಾಗಿ ಕೆಲಸ ಮಾಡುತ್ತವೆ. ಸ್ಕ್ಯಾನ್ ಮಾಡಿದ PDFಗಳಿಗೆ OCR ಬೇಕು.',
    dropPdfs: 'PDFಗಳನ್ನು ಇಲ್ಲಿ ಬಿಡಿ',
    or: 'ಅಥವಾ',
    browseFiles: 'ಫೈಲ್‌ಗಳನ್ನು ಬ್ರೌಸ್ ಮಾಡಿ',
    uploadFormats: 'PDF · TXT · MD · 32 MB',
    uploadingFiles: '{count} ಫೈಲ್(ಗಳು) ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿವೆ…',
    indexingFiles: 'ಹೊರತೆಗೆದು, ಎಂಬೆಡ್ ಮಾಡಿ, ಸೂಚ್ಯಂಕ ಮಾಡಲಾಗುತ್ತಿದೆ…',
    dismissUploadErrors: 'ಅಪ್‌ಲೋಡ್ ದೋಷಗಳನ್ನು ವಜಾಗೊಳಿಸಿ',
    removeDocument: 'ದಾಖಲೆ ತೆಗೆದುಹಾಕಿ',
    viewDocument: '{name} ನೋಡಿ',
    indexed: 'ಸೂಚ್ಯಂಕ ಮಾಡಲಾಗಿದೆ',
    chunksIndexed: '{count} ಚಂಕ್‌ಗಳನ್ನು ಸೂಚ್ಯಂಕ ಮಾಡಲಾಗಿದೆ',
    hybridSearch: 'ಹೈಬ್ರಿಡ್ ಹುಡುಕಾಟ',
    scannedPages: '{count} ಸ್ಕ್ಯಾನ್ ಪುಟಗಳನ್ನು ಬಿಟ್ಟುಬಿಡಲಾಗಿದೆ — ಸೂಚ್ಯಂಕಕ್ಕೆ OCR ಚಲಾಯಿಸಿ.',
    noConversations: 'ಇನ್ನೂ ಸಂಭಾಷಣೆಗಳಿಲ್ಲ.',
    askToStart: 'ಪ್ರಾರಂಭಿಸಲು ಒಂದು ಪ್ರಶ್ನೆ ಕೇಳಿ.',
    messagesCount: '{count} ಸಂದೇಶಗಳು',
    stepsCount: '{count} ಹಂತಗಳು',
    renameConversation: 'ಸಂಭಾಷಣೆ ಮರುನಾಮಕರಣ ಮಾಡಿ',
    deleteConversation: 'ಸಂಭಾಷಣೆ ಅಳಿಸಿ',
    document: 'ದಾಖಲೆ',
    loading: 'ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    openOriginal: 'ಮೂಲ ತೆರೆಯಿರಿ',
    deleteDocument: 'ದಾಖಲೆ ಅಳಿಸಿ',
    indexedPages: 'ಸೂಚ್ಯಂಕ ಮಾಡಿದ ಪುಟಗಳು · {count}',
    loadingDocumentIndex: 'ದಾಖಲೆ ಸೂಚ್ಯಂಕ ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    noIndexedText:
      'ಸೂಚ್ಯಂಕ ಮಾಡಿದ ಪಠ್ಯ ಸಿಗಲಿಲ್ಲ. ಈ ದಾಖಲೆಗೆ OCR ಬೇಕಾಗಬಹುದು.',
    page: 'ಪುಟ {page}',
    plainTextSource: 'ಸರಳ ಪಠ್ಯ ಮೂಲ',
    newTab: 'ಹೊಸ ಟ್ಯಾಬ್',
    citedPassage: 'ಉಲ್ಲೇಖಿತ ಭಾಗ',
    fullSource: 'ಪೂರ್ಣ ಮೂಲ',
    loadingOriginalText: 'ಮೂಲ ಪಠ್ಯ ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    originalUnavailable: 'ಮೂಲ ಫೈಲ್ ಲಭ್ಯವಿಲ್ಲ.',
    enterToSend: 'ಕಳುಹಿಸಲು Enter · ಹೊಸ ಸಾಲಿಗೆ Shift + Enter',
    enterToSendMic:
      'ಕಳುಹಿಸಲು Enter · ಹೊಸ ಸಾಲಿಗೆ Shift + Enter · ಮೈಕ್ ಸಂಪಾದಿಸಬಹುದಾದ ಪಠ್ಯ ಸೇರಿಸುತ್ತದೆ',
    verifyClaims: 'ಮುಖ್ಯ ಹೇಳಿಕೆಗಳನ್ನು ಉಲ್ಲೇಖಿತ ಪುಟದೊಂದಿಗೆ ಪರಿಶೀಲಿಸಿ.',
    docsChunks: '{docs} ದಾಖಲೆಗಳು · {chunks} ಚಂಕ್‌ಗಳು',
    docsCount: '{count} ದಾಖಲೆಗಳು',
    docsCountOne: '{count} ದಾಖಲೆ',
    pagesCount: '{count} ಪುಟಗಳು',
    pagesCountOne: '{count} ಪುಟ',
    chunksCount: '{count} ಚಂಕ್‌ಗಳು',
    chunksCountOne: '{count} ಚಂಕ್',
    messagesCountOne: '{count} ಸಂದೇಶ',
    stepsCountOne: '{count} ಹಂತ',
    chunksIndexedOne: '{count} ಚಂಕ್ ಸೂಚ್ಯಂಕ ಮಾಡಲಾಗಿದೆ',
    toggleSidebar: 'ಕಾರ್ಯಕ್ಷೇತ್ರ ಪಕ್ಕಪಟ್ಟಿಯನ್ನು ಟಾಗಲ್ ಮಾಡಿ',
    closeSidebar: 'ಕಾರ್ಯಕ್ಷೇತ್ರ ಪಕ್ಕಪಟ್ಟಿಯನ್ನು ಮುಚ್ಚಿ',
    speechUnsupported:
      'ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಬೆಂಬಲಿತವಲ್ಲ. ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಟೈಪ್ ಮಾಡಬಹುದು.',
    speechDenied:
      'ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ಬ್ರೌಸರ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ಅನುಮತಿ ನೀಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    speechAudioCapture:
      'ಮೈಕ್ರೊಫೋನ್ ಸಿಗಲಿಲ್ಲ. ಅದು ಸಂಪರ್ಕಗೊಂಡಿದೆಯೇ ಎಂದು ಪರಿಶೀಲಿಸಿ.',
    speechNoSpeech: 'ಮಾತು ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಸ್ಪಷ್ಟವಾಗಿ ಮಾತನಾಡಿ.',
    speechNetwork:
      'ಧ್ವನಿ ಸೇವೆ ತಲುಪಲಿಲ್ಲ. ಸಂಪರ್ಕ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    speechLanguageUnsupported:
      'ಆಯ್ಕೆ ಮಾಡಿದ ಭಾಷೆ ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಬೆಂಬಲಿತವಲ್ಲ. ಬೇರೆ ಭಾಷೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
    speechAborted: 'ಧ್ವನಿ ಇನ್‌ಪುಟ್ ರದ್ದಾಗಿದೆ.',
    speechUnexpected:
      'ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ಅನಿರೀಕ್ಷಿತವಾಗಿ ನಿಂತಿತು. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
    speechStartFailed:
      'ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಪ್ರಾರಂಭವಾಗಲಿಲ್ಲ. ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿ ಪರಿಶೀಲಿಸಿ.',
  },
}

type I18nValue = {
  language: LanguageCode
  setLanguage: (code: LanguageCode) => void
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
  languageLabel: string
}

const I18nContext = createContext<I18nValue | null>(null)

function isLanguageCode(value: string): value is LanguageCode {
  return LANGUAGES.some((entry) => entry.code === value)
}

function initialLanguage(): LanguageCode {
  if (typeof window === 'undefined') return DEFAULT_LANGUAGE
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved && isLanguageCode(saved)) return saved
  } catch {
    // Storage can be unavailable in private or hardened browser modes.
  }
  return DEFAULT_LANGUAGE
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  )
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(initialLanguage)

  const setLanguage = useCallback((next: LanguageCode) => {
    setLanguageState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Persisting the preference is optional.
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      const dictionary = translations[language]
      const template = dictionary[key] ?? en[key]
      return interpolate(template, vars)
    },
    [language],
  )

  const value = useMemo<I18nValue>(
    () => ({
      language,
      setLanguage,
      t,
      languageLabel:
        LANGUAGES.find((entry) => entry.code === language)?.nativeName ?? 'English',
    }),
    [language, setLanguage, t],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (!value) throw new Error('useI18n must be used inside LanguageProvider')
  return value
}
