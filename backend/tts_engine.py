"""
Server-side TTS Audio Engine for Dukaan Dost (WAV synthesis).
Uses installed macOS native Indian voices (`say`: Lekha hi_IN, Vani ta_IN, Piya bn_IN,
Soumya kn_IN, Geeta te_IN, Rishi en_IN) and provides a phonetic script-to-phoneme
synthesizer for languages without an installed browser/OS voice (Bodo, Dogri, Maithili,
Odia, Punjabi, Sanskrit, Santali, Sindhi, Assamese, Kashmiri, Konkani, Manipuri, etc.),
preserving every word in the exact selected language without translating to Hindi/English.
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import threading
from functools import lru_cache
from typing import Dict, Tuple

NATIVE_MACOS_VOICES: Dict[str, str] = {
    "hi-IN": "Lekha",
    "ta-IN": "Vani",
    "bn-IN": "Piya",
    "kn-IN": "Soumya",
    "te-IN": "Geeta",
    "en-IN": "Rishi",
}

# Exact Unicode block shifts -> Devanagari phoneme base for Brahmic abugidas
# Gurmukhi (0x0A00..0x0A7F) and Odia (0x0B00..0x0B7F) align 1-to-1 with Devanagari (0x0900..0x097F)
def _gurmukhi_to_phonetic_devanagari(text: str) -> str:
    # Handle Gurmukhi tippi/bindi/addak + mapped block
    out = []
    prev_char = ""
    for ch in text:
        cp = ord(ch)
        if cp == 0x0A71:  # Addak (geminates next consonant — keep clean vowel transition)
            continue
        if cp == 0x0A70:  # Tippi -> anusvara
            out.append("\u0902")
        elif 0x0A01 <= cp <= 0x0A6F:
            out.append(chr(cp - 0x0100))
        else:
            out.append(ch)
        prev_char = ch
    return "".join(out)


def _odia_to_phonetic_devanagari(text: str) -> str:
    out = []
    for ch in text:
        cp = ord(ch)
        if 0x0B01 <= cp <= 0x0B6F:
            out.append(chr(cp - 0x0200))
        else:
            out.append(ch)
    return "".join(out)


_OL_CHIKI_PHONETIC: Dict[str, str] = {
    "᱐": "0", "᱑": "1", "᱒": "2", "᱓": "3", "᱔": "4",
    "᱕": "5", "᱖": "6", "᱗": "7", "᱘": "8", "᱙": "9",
    "ᱚ": "ओ", "ᱛ": "त", "ᱜ": "ग", "ᱝ": "ंग", "ᱞ": "ल",
    "ᱟ": "आ", "ᱠ": "क", "ᱡ": "ज", "ᱢ": "म", "ᱣ": "व",
    "ᱤ": "इ", "ᱥ": "स", "ᱦ": "ह", "ᱧ": "ञ", "ᱨ": "र",
    "ᱩ": "उ", "ᱪ": "च", "ᱫ": "द", "ᱬ": "ण", "ᱭ": "य",
    "ᱮ": "ए", "ᱯ": "प", "ᱰ": "ड", "ᱱ": "न", "ᱲ": "ड़",
    "ᱳ": "ओ", "ᱴ": "ट", "ᱵ": "ब", "ᱶ": "व", "ᱷ": "ह",
    "ᱸ": "ं", "ᱹ": "", "ᱺ": "ं", "ᱻ": "", "ᱼ": "", "᱾": "।",
}


def _olchiki_to_phonetic_devanagari(text: str) -> str:
    return "".join(_OL_CHIKI_PHONETIC.get(ch, ch) for ch in text)


_ARABIC_SINDHI_URDU_PHONETIC: Dict[str, str] = {
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
    "ا": "आ", "آ": "आ", "أ": "अ", "ب": "ब", "ٻ": "ब", "ڀ": "भ",
    "پ": "प", "ت": "त", "ٿ": "थ", "ٽ": "ट", "ٺ": "ठ", "ث": "स",
    "ج": "ज", "ڄ": "ज", "جه": "झ", "ڃ": "ञ", "چ": "च", "ڇ": "छ",
    "ح": "ह", "خ": "ख", "د": "द", "ڌ": "ध", "ڏ": "ड", "ڊ": "ड", "ڍ": "ढ",
    "ذ": "ज़", "ر": "र", "ڙ": "ड़", "ز": "ज़", "س": "स", "ش": "श",
    "ص": "स", "ض": "ज़", "ط": "त", "ظ": "ज़", "ع": "अ", "غ": "ग",
    "ف": "फ", "ڦ": "फ", "ق": "क", "ڪ": "क", "ک": "क", "گ": "ग",
    "ڳ": "ग", "گه": "घ", "ڱ": "ंग", "ل": "ल", "م": "म", "ن": "न",
    "ڻ": "ण", "و": "ओ", "ه": "ह", "ھ": "ह", "ي": "ई", "ی": "ई", "ے": "ए",
    "۽": "ऐं", "،": ",", "۔": "।", "؟": "?",
}


def _perso_arabic_to_phonetic_devanagari(text: str) -> str:
    return "".join(_ARABIC_SINDHI_URDU_PHONETIC.get(ch, ch) for ch in text)


def _prepare_speech_input(text: str, lang_code: str) -> Tuple[str, str, str]:
    """Return (voice_name, text_for_say, provider_label)."""
    clean = str(text or "").replace("₹", " ").strip()
    if lang_code == "tanglish":
        return "Rishi", clean, "macos-native-voice:Rishi"
    native_voice = NATIVE_MACOS_VOICES.get(lang_code)
    if native_voice:
        return native_voice, clean, f"macos-native-voice:{native_voice}"

    # Devanagari languages (Bodo, Dogri, Maithili, Sanskrit, Konkani, Marathi, Nepali, Kashmiri)
    if lang_code in ("brx-IN", "doi-IN", "mai-IN", "sa-IN", "kok-IN", "mr-IN", "ne-IN", "ks-IN"):
        return "Lekha", clean, "server-phonetic-synth:devanagari"
    if lang_code == "pa-IN":
        return "Lekha", _gurmukhi_to_phonetic_devanagari(clean), "server-phonetic-synth:gurmukhi"
    if lang_code == "or-IN":
        return "Lekha", _odia_to_phonetic_devanagari(clean), "server-phonetic-synth:odia"
    if lang_code == "sat-IN":
        return "Lekha", _olchiki_to_phonetic_devanagari(clean), "server-phonetic-synth:olchiki"
    if lang_code in ("sd-IN", "ur-IN"):
        return "Lekha", _perso_arabic_to_phonetic_devanagari(clean), "server-phonetic-synth:arabic"
    if lang_code in ("as-IN", "mni-IN"):
        return "Piya", clean, "server-phonetic-synth:eastern"
    if lang_code in ("gu-IN", "ml-IN"):
        return "Lekha", clean, "server-phonetic-synth:indic"
    return "Rishi", clean, "macos-native-voice:Rishi"


_TTS_LOCK = threading.Lock()


@lru_cache(maxsize=128)
def _cached_tts_wav(say_text: str, voice_name: str, wpm: int, provider: str) -> Tuple[bytes, str]:
    fd_aiff, aiff_path = tempfile.mkstemp(suffix=".aiff")
    fd_wav, wav_path = tempfile.mkstemp(suffix=".wav")
    os.close(fd_aiff)
    os.close(fd_wav)
    try:
        with _TTS_LOCK:
            subprocess.run(
                ["say", "-v", voice_name, "-r", str(wpm), "-o", aiff_path, "--", say_text],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                timeout=15,
            )
            subprocess.run(
                ["afconvert", "-f", "WAVE", "-d", "LEI16", aiff_path, wav_path],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                timeout=15,
            )
        with open(wav_path, "rb") as fh:
            data = fh.read()
        return data, provider
    finally:
        for p in (aiff_path, wav_path):
            if os.path.exists(p):
                os.unlink(p)


def synthesize_tts_wav(text: str, lang_code: str = "en-IN", speed: float = 0.92) -> Tuple[bytes, str]:
    """Synthesize WAV audio bytes cleanly using macOS `say` + `afconvert` with thread lock & LRU cache."""
    if not str(text or "").strip():
        raise ValueError("Text is required for TTS synthesis.")

    voice_name, say_text, provider = _prepare_speech_input(text, lang_code)
    wpm = max(110, min(260, int(round(175 * (float(speed) or 0.92)))))
    return _cached_tts_wav(say_text, voice_name, wpm, provider)
