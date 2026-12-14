from __future__ import annotations

import re

DEFAULT_LANGUAGE = "en-US"

# Language codes are BCP-47 tags shared by the UI, the speech recogniser and
# the answer layer. Keep this list in sync with frontend/src/lib/i18n.tsx.
SUPPORTED_LANGUAGES: dict[str, str] = {
    "en-US": "English",
    "te-IN": "Telugu",
    "hi-IN": "Hindi",
    "ta-IN": "Tamil",
    "kn-IN": "Kannada",
}

# Script detection is used when the user types a language different from the
# one selected in the interface. Only the scripts supported by the UI are
# checked; Latin text falls back to English.
_SCRIPT_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("te-IN", re.compile(r"[\u0C00-\u0C7F]")),
    ("kn-IN", re.compile(r"[\u0C80-\u0CFF]")),
    ("ta-IN", re.compile(r"[\u0B80-\u0BFF]")),
    ("hi-IN", re.compile(r"[\u0900-\u097F]")),
]

_INSUFFICIENT_EVIDENCE: dict[str, str] = {
    "en-US": "I could not find sufficient relevant information in your uploaded documents to answer this question.",
    "te-IN": "మీ అప్‌లోడ్ చేసిన పత్రాలలో ఈ ప్రశ్నకు సమాధానం ఇవ్వడానికి సరిపడా సంబంధిత సమాచారం నాకు దొరకలేదు.",
    "hi-IN": "आपके अपलोड किए गए दस्तावेज़ों में इस प्रश्न का उत्तर देने के लिए पर्याप्त प्रासंगिक जानकारी मुझे नहीं मिली।",
    "ta-IN": "உங்கள் பதிவேற்றிய ஆவணங்களில் இந்தக் கேள்விக்கு பதிலளிக்க போதுமான தொடர்புடைய தகவல் எனக்குக் கிடைக்கவில்லை.",
    "kn-IN": "ನಿಮ್ಮ ಅಪ್‌ಲೋಡ್ ಮಾಡಿದ ದಾಖಲೆಗಳಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರಿಸಲು ಸಾಕಷ್ಟು ಸಂಬಂಧಿತ ಮಾಹಿತಿ ನನಗೆ ಸಿಗಲಿಲ್ಲ.",
}

# Extractive (demo) answers keep the source quotation verbatim. These strings
# translate only the surrounding scaffold, never the quoted evidence.
_DEMO_LABELS: dict[str, dict[str, str]] = {
    "en-US": {
        "heading": "**Relevant evidence**",
        "footer": (
            "_{passages} passage{p} quoted from {documents} document{d}. Demo mode quotes evidence "
            "verbatim instead of synthesising an answer — add `OPENAI_API_KEY` to `backend/.env` for "
            "LLM answers and multi-round agent search._"
        ),
        "verbatim_note": "",
    },
    "te-IN": {
        "heading": "**సంబంధిత ఆధారాలు**",
        "footer": (
            "_{passages} భాగాలు {documents} పత్రం నుండి ఉల్లేఖించబడ్డాయి. డెమో మోడ్ సమాధానాన్ని "
            "సృష్టించకుండా ఆధారాలను యథాతథంగా ఉల్లేఖిస్తుంది. LLM సమాధానాలు మరియు అనువాదం కోసం "
            "`backend/.env`లో `OPENAI_API_KEY` జోడించండి._"
        ),
        "verbatim_note": (
            "_గమనిక: మూల పత్రం ఇంగ్లీషులో ఉంది, కాబట్టి ఉల్లేఖించిన ఆధారం ఇంగ్లీషులోనే చూపబడింది. "
            "అనువదించిన సమాధానం కోసం LLM కీని ఎనేబుల్ చేయండి._"
        ),
    },
    "hi-IN": {
        "heading": "**प्रासंगिक साक्ष्य**",
        "footer": (
            "_{passages} अंश {documents} दस्तावेज़ से उद्धृत। डेमो मोड उत्तर बनाने के बजाय साक्ष्य को "
            "शब्दशः उद्धृत करता है — LLM उत्तर और अनुवाद के लिए `backend/.env` में `OPENAI_API_KEY` जोड़ें।_"
        ),
        "verbatim_note": (
            "_नोट: मूल दस्तावेज़ अंग्रेज़ी में है, इसलिए उद्धृत साक्ष्य अंग्रेज़ी में दिखाया गया है। "
            "अनुवादित उत्तर के लिए LLM कुंजी सक्षम करें।_"
        ),
    },
    "ta-IN": {
        "heading": "**தொடர்புடைய ஆதாரம்**",
        "footer": (
            "_{passages} பகுதிகள் {documents} ஆவணத்திலிருந்து மேற்கோள் காட்டப்பட்டுள்ளன. டெமோ முறை "
            "பதிலை உருவாக்காமல் ஆதாரத்தை அப்படியே மேற்கோள் காட்டுகிறது — LLM பதில்கள் மற்றும் "
            "மொழிபெயர்ப்புக்கு `backend/.env` இல் `OPENAI_API_KEY` சேர்க்கவும்._"
        ),
        "verbatim_note": (
            "_குறிப்பு: மூல ஆவணம் ஆங்கிலத்தில் உள்ளது, எனவே மேற்கோள் காட்டப்பட்ட ஆதாரம் ஆங்கிலத்தில் "
            "காட்டப்படுகிறது. மொழிபெயர்க்கப்பட்ட பதிலுக்கு LLM விசையை இயக்கவும்._"
        ),
    },
    "kn-IN": {
        "heading": "**ಸಂಬಂಧಿತ ಆಧಾರ**",
        "footer": (
            "_{passages} ಭಾಗಗಳನ್ನು {documents} ದಾಖಲೆಯಿಂದ ಉಲ್ಲೇಖಿಸಲಾಗಿದೆ. ಡೆಮೊ ಮೋಡ್ ಉತ್ತರವನ್ನು "
            "ರಚಿಸದೆ ಆಧಾರವನ್ನು ಅದೇ ರೂಪದಲ್ಲಿ ಉಲ್ಲೇಖಿಸುತ್ತದೆ — LLM ಉತ್ತರಗಳು ಮತ್ತು ಅನುವಾದಕ್ಕಾಗಿ "
            "`backend/.env` ನಲ್ಲಿ `OPENAI_API_KEY` ಸೇರಿಸಿ._"
        ),
        "verbatim_note": (
            "_ಸೂಚನೆ: ಮೂಲ ದಾಖಲೆ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿದೆ, ಆದ್ದರಿಂದ ಉಲ್ಲೇಖಿಸಿದ ಆಧಾರವನ್ನು ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿಯೇ "
            "ತೋರಿಸಲಾಗಿದೆ. ಅನುವಾದಿತ ಉತ್ತರಕ್ಕಾಗಿ LLM ಕೀಲಿಯನ್ನು ಸಕ್ರಿಯಗೊಳಿಸಿ._"
        ),
    },
}


def normalise_language(value: object, fallback: str = DEFAULT_LANGUAGE) -> str:
    """Return a supported BCP-47 code, accepting base tags such as ``te``."""

    if isinstance(value, str):
        cleaned = value.strip().lower().replace("_", "-")
        for code in SUPPORTED_LANGUAGES:
            if cleaned == code.lower():
                return code
        base = cleaned.split("-")[0]
        for code in SUPPORTED_LANGUAGES:
            if code.split("-")[0] == base:
                return code
    return fallback


def detect_language(text: str) -> str:
    """Detect one of the supported scripts; Latin text defaults to English."""

    counts = {code: len(pattern.findall(text or "")) for code, pattern in _SCRIPT_PATTERNS}
    code, count = max(counts.items(), key=lambda item: item[1])
    return code if count else DEFAULT_LANGUAGE


def resolve_answer_language(requested: object, question: str) -> str:
    """Pick the answer language from the explicit selection or typed script."""

    selected = normalise_language(requested, DEFAULT_LANGUAGE)
    if selected != DEFAULT_LANGUAGE:
        return selected
    return detect_language(question)


def language_name(code: str) -> str:
    return SUPPORTED_LANGUAGES.get(normalise_language(code), SUPPORTED_LANGUAGES[DEFAULT_LANGUAGE])


def insufficient_message(code: str) -> str:
    return _INSUFFICIENT_EVIDENCE[normalise_language(code)]


def demo_labels(code: str) -> dict[str, str]:
    return _DEMO_LABELS[normalise_language(code)]
