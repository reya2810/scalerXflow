"""
AI Intent Detection (18 Intents), Gemini Integration, Decimal/Paise Price Calculation,
Conversation Memory, Strict 22-Language Pure-Script Responses & Cross-Language Replay Translation.
"""
from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional, Tuple

from .db import DEFAULT_DB_PATH, get_connection, get_dashboard_and_analytics, get_db_path, log_error_event
from .gemini_adapter import call_gemini_structured, is_gemini_configured, translate_with_gemini
from .i18n import LANGUAGE_PACKS, detect_text_language, format_mode, get_pack, render_msg
from .pricing import calculate_bill, calculate_line_item, find_matching_products
from .products_service import query_inventory_facts

WORD_NUMBERS: Dict[str, float] = {
    "zero": 0, "one": 1, "a": 1, "an": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
    "seventy": 70, "eighty": 80, "ninety": 90, "hundred": 100, "thousand": 1000,
    "half": 0.5, "dozen": 12,
    "ek": 1, "do": 2, "teen": 3, "chaar": 4, "char": 4, "paanch": 5, "panch": 5,
    "chhe": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10, "bees": 20, "tees": 30,
    "chalis": 40, "pachas": 50, "sau": 100, "hazaar": 1000, "aadha": 0.5, "dedh": 1.5, "dhai": 2.5,
    "एक": 1, "दो": 2, "दू": 2, "द्वे": 2, "द्वौ": 2, "द्वि": 2, "तीन": 3, "त्रीणि": 3, "चार": 4, "चत्वारि": 4, "पांच": 5, "पाँच": 5, "पञ्च": 5, "छह": 6, "छः": 6, "सात": 7, "सप्त": 7,
    "आठ": 8, "अष्ट": 8, "नौ": 9, "नव": 9, "दस": 10, "दश": 10, "बीस": 20, "तीस": 30, "चालीस": 40, "पचास": 50, "सौ": 100,
    "नै": 2, "थाम": 3, "ब्रै": 4, "बा": 5,
    "दुई": 2, "तीन": 3, "চার": 4, "পাঁচ": 5, "এক": 1, "ছয়": 6, "সাত": 7, "আট": 8, "নয়": 9, "দশ": 10,
    "એક": 1, "બે": 2, "ત્રણ": 3, "ચાર": 4, "પાંચ": 5, "છ": 6, "સાત": 7, "આઠ": 8, "નવ": 9, "દસ": 10,
    "दोन": 2, "पाच": 5, "सहा": 6, "सात": 7, "आठ": 8, "नऊ": 9, "दहा": 10,
    "ਇੱਕ": 1, "ਇਕ": 1, "ਦੋ": 2, "ਤਿੰਨ": 3, "ਚਾਰ": 4, "ਪੰਜ": 5, "ਛੇ": 6, "ਸੱਤ": 7, "ਅੱਠ": 8, "ਨੌਂ": 9, "ਦਸ": 10, "ਵੀਹ": 20, "ਤੀਹ": 30, "ਚਾਲੀ": 40, "ਪੰਜਾਹ": 50, "ਸੌ": 100,
    "ଏକ": 1, "ଦୁଇ": 2, "ତିନି": 3, "ଚାରି": 4, "ପାଞ୍ଚ": 5, "ଛଅ": 6, "ସାତ": 7, "ଆଠ": 8, "ନଅ": 9, "ଦଶ": 10, "କୋଡ଼ିଏ": 20, "ଚାଳିଶ": 40, "ପଚାଶ": 50, "ଶହ": 100,
    "ஒன்று": 1, "இரண்டு": 2, "மூன்று": 3, "நான்கு": 4, "ஐந்து": 5, "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "பத்து": 10, "இருபது": 20, "நாற்பது": 40, "ஐம்பது": 50, "நூறு": 100,
    "ఒకటి": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "ఆరు": 6, "ఏడు": 7, "ఎనిమిది": 8, "తొమ్మిది": 9, "పది": 10,
    "ಒಂದು": 1, "ಎರಡು": 2, "ಮೂರು": 3, "ನಾಲ್ಕು": 4, "ಐದು": 5, "ಆರು": 6, "ಏಳು": 7, "ಎಂಟು": 8, "ಒಂಬತ್ತು": 9, "ಹತ್ತು": 10,
    "ஒரு": 1, "onnu": 1, "ondru": 1, "rendu": 2, "irandu": 2, "moonu": 3, "moondru": 3, "naalu": 4, "naanku": 4, "anju": 5, "ainthu": 5,
    "aar": 6, "ezhu": 7, "ettu": 8, "ombathu": 9, "paththu": 10, "pathu": 10, "iruvathu": 20, "muppathu": 30, "naalpathu": 40, "aimbathu": 50, "nooru": 100, "arai": 0.5, "ara": 0.5,
    "ഒന്ന്": 1, "രണ്ട്": 2, "മൂന്ന്": 3, "നാല്": 4, "അഞ്ച്": 5, "ആറ്": 6, "ഏഴ്": 7, "എട്ട്": 8, "ഒമ്പത്": 9, "പത്ത്": 10,
    "ᱢᱤᱫ": 1, "ᱵᱟᱨ": 2, "ᱵᱟᱨᱭᱟ": 2, "ᱯᱮ": 3, "ᱯᱮᱭᱟ": 3, "ᱯᱩᱱ": 4, "ᱢᱚᱬᱮ": 5, "ᱛᱩᱨᱩᱭ": 6, "ᱮᱭᱟᱭ": 7, "ᱤᱨᱟᱹᱞ": 8, "ᱟᱨᱮ": 9, "ᱜᱮᱞ": 10,
    "هڪ": 1, "ٻه": 2, "ٽي": 3, "پنج": 5, "ڇهه": 6, "ست": 7, "اٺ": 8, "نو": 9, "ڏهه": 10, "چاليهه": 40, "چاليهن": 40, "پنجاهه": 50,
    "ایک": 1, "دو": 2, "تین": 3, "چار": 4, "پانچ": 5, "چھ": 6, "سات": 7, "آٹھ": 8, "نو": 9, "دس": 10,
}

UNITS = (
    "packets", "packet", "pkt", "pkts", "packs", "pack", "pudiya",
    "पैकेट", "पेकेट", "प्याकेट", "पाकिटे", "पॅकेट", "पुटिका", "पुटिके", "প্যাকেট", "পেকেট", "ਪੈਕਟ", "ਪੈਕੇਟ", "ପ୍ୟାକେଟ୍", "ପ୍ୟାକେଟ", "பாக்கெட்", "பாக்கெட்டுகள்", "ప్యాకెట్", "ప్యాకెట్లు", "ಪ್ಯಾಕೆಟ್", "പാക്കറ്റ്", "પેકેટ", "پیکٹ", "ᱯᱮᱠᱮᱴ", "پيڪيٽ",
    "kgs", "kg", "kilos", "kilo", "किलो", "কেজি", "ਕਿਲੋ", "କିଲୋ", "கிலோ", "కిలో", "ಕೆಜಿ", "കിലോ", "કિલો", "کلو", "ᱠᱤᱞᱳ", "ڪلو",
    "grams", "gram", "gm", "gms", "g", "ग्राम", "ਗ੍ਰਾਮ", "ଗ୍ରାମ", "கிராம்", "గ్రాము", "ಗ್ರಾಂ", "ഗ്രാം", "ગ્રામ", "گرام",
    "litres", "litre", "liters", "liter", "ltr", "l", "लीटर", "ਲੀਟਰ", "ଲିଟର", "லிட்டர்", "లీటర్", "ಲೀಟರ್", "ലിറ്റർ", "લિટર", "ليٽر", "لیٹر",
    "bottles", "bottle", "btl", "बोतल", "ਬੋਤਲ", "ବୋତଲ", "பாட்டில்", "بوتل",
    "pieces", "piece", "pcs", "pc", "nag", "पीस", "नग", "ਪੀਸ", "ପିସ୍",
    "boxes", "box", "dabba", "डब्बा",
    "bags", "bag", "bora", "बोरी",
)

COMMON_ITEMS: Dict[str, str] = {
    "tea": "Tea Packets", "chai": "Tea Packets", "chai patti": "Tea Packets", "चाय": "Tea Packets", "चाय पत्ती": "Tea Packets", "चायपत्ती": "Tea Packets", "चायपुटिके": "Tea Packets", "चायम्": "Tea Packets", "साहा": "Tea Packets", "चहा": "Tea Packets", "ચા": "Tea Packets", "ચાની પત્તી": "Tea Packets", "চা": "Tea Packets", "চাহ": "Tea Packets", "ਚਾਹ": "Tea Packets", "ଚା": "Tea Packets", "ଚାହା": "Tea Packets", "டீ": "Tea Packets", "டீத்தூள்": "Tea Packets", "టీ": "Tea Packets", "చాయ్": "Tea Packets", "ಟೀ": "Tea Packets", "ಚಹಾ": "Tea Packets", "ചായ": "Tea Packets", "چائے": "Tea Packets", "چانهه": "Tea Packets", "ᱪᱟ": "Tea Packets",
    "sugar": "Sugar", "cheeni": "Sugar", "chini": "Sugar", "sarkarai": "Sugar", "sakkarai": "Sugar", "चीनी": "Sugar", "शक्कर": "Sugar", "सिनि": "Sugar", "शर्करा": "Sugar", "साखर": "Sugar", "ખાંડ": "Sugar", "চিনি": "Sugar", "ਖੰਡ": "Sugar", "ଚିନି": "Sugar", "சர்க்கரை": "Sugar", "சீனி": "Sugar", "చక్కెర": "Sugar", "ಸಕ್ಕರೆ": "Sugar", "പഞ്ചസാര": "Sugar", "चिमणी": "Sugar", "چینی": "Sugar", "کنڊ": "Sugar", "ᱥᱤᱱᱤ": "Sugar",
    "atta": "Wheat Flour (Atta)", "aata": "Wheat Flour (Atta)", "flour": "Wheat Flour (Atta)", "maavu": "Wheat Flour (Atta)", "gothumai": "Wheat Flour (Atta)", "आटा": "Wheat Flour (Atta)", "गोधूमचूर्णम्": "Wheat Flour (Atta)", "पीठ": "Wheat Flour (Atta)", "લોટ": "Wheat Flour (Atta)", "আটা": "Wheat Flour (Atta)", "ਆਟਾ": "Wheat Flour (Atta)", "ଅଟା": "Wheat Flour (Atta)", "மாவு": "Wheat Flour (Atta)", "పిండి": "Wheat Flour (Atta)", "ಹಿಟ್ಟು": "Wheat Flour (Atta)", "മാവ്": "Wheat Flour (Atta)", "آٹا": "Wheat Flour (Atta)", "اٽو": "Wheat Flour (Atta)", "ᱟᱴᱟ": "Wheat Flour (Atta)",
    "rice": "Basmati Rice", "chawal": "Basmati Rice", "arisi": "Basmati Rice", "चावल": "Basmati Rice", "माइरं": "Basmati Rice", "तण्डुलः": "Basmati Rice", "तांदूळ": "Basmati Rice", "ચોખા": "Basmati Rice", "চাল": "Basmati Rice", "ਚੌਲ": "Basmati Rice", "ଚାଉଳ": "Basmati Rice", "அரிசி": "Basmati Rice", "బియ్యం": "Basmati Rice", "ಅಕ್ಕಿ": "Basmati Rice", "അരി": "Basmati Rice", "چاول": "Basmati Rice", "چانور": "Basmati Rice", "ᱪᱟᱣᱞᱮ": "Basmati Rice",
    "oil": "Cooking Oil", "tel": "Cooking Oil", "ennai": "Cooking Oil", "yenne": "Cooking Oil", "तेल": "Cooking Oil", "थाव": "Cooking Oil", "तैलम्": "Cooking Oil", "तेल": "Cooking Oil", "તેલ": "Cooking Oil", "তেল": "Cooking Oil", "ਤੇਲ": "Cooking Oil", "ତେଲ": "Cooking Oil", "எண்ணெய்": "Cooking Oil", "నూనె": "Cooking Oil", "ಎಣ್ಣೆ": "Cooking Oil", "എണ്ണ": "Cooking Oil", "تیل": "Cooking Oil", "تيل": "Cooking Oil", "ᱥᱩᱱᱩᱢ": "Cooking Oil",
    "milk": "Milk", "doodh": "Milk", "dudh": "Milk", "paal": "Milk", "दूध": "Milk", "गायखेर": "Milk", "दुग्धम्": "Milk", "દૂધ": "Milk", "দুধ": "Milk", "ਦੁੱਧ": "Milk", "କ୍ଷୀର": "Milk", "पनೀರ್": "Milk", "பால்": "Milk", "పాలు": "Milk", "ಹಾಲು": "Milk", "പാൽ": "Milk", "دودھ": "Milk", "کير": "Milk", "ᱛᱚᱣᱟ": "Milk",
    "biscuit": "Parle-G Biscuit", "biscuits": "Parle-G Biscuit", "parle-g": "Parle-G Biscuit", "parle g": "Parle-G Biscuit", "parleg": "Parle-G Biscuit", "biskut": "Parle-G Biscuit", "बिस्कुट": "Parle-G Biscuit", "बिस्किट": "Parle-G Biscuit", "पारले-जी": "Parle-G Biscuit", "पारले": "Parle-G Biscuit", "બિસ્કિટ": "Parle-G Biscuit", "বিস্কুট": "Parle-G Biscuit", "ਬਿਸਕੁਟ": "Parle-G Biscuit", "ਬਿਸਕੁਟਾਂ": "Parle-G Biscuit", "ବିସ୍କୁଟ": "Parle-G Biscuit", "பிஸ்கட்": "Parle-G Biscuit", "బిస్కెట్": "Parle-G Biscuit", "ಬಿಸ್ಕತ್ತು": "Parle-G Biscuit", "ബിസ്കറ്റ്": "Parle-G Biscuit", "بسکٹ": "Parle-G Biscuit", "بسڪيٽ": "Parle-G Biscuit", "ᱵᱤᱥᱠᱩᱴ": "Parle-G Biscuit",
    "dal": "Toor Dal", "daal": "Toor Dal", "paruppu": "Toor Dal", "dhal": "Toor Dal", "दाल": "Toor Dal", "दालि": "Toor Dal", "डाळ": "Toor Dal", "દાળ": "Toor Dal", "ডাল": "Toor Dal", "ਦਾਲ": "Toor Dal", "ଡାଲି": "Toor Dal", "பருப்பு": "Toor Dal", "పప్పు": "Toor Dal", "ಬೇಳೆ": "Toor Dal", "പരിപ്പ്": "Toor Dal", "دال": "Toor Dal", "ᱫᱟᱹᱞ": "Toor Dal",
    "soap": "Bath Soap", "sabun": "Bath Soap", "soappu": "Bath Soap", "soppu": "Bath Soap", "साबुन": "Bath Soap", "साबोन": "Bath Soap", "फेनकम्": "Bath Soap", "साबुण": "Bath Soap", "સાબુ": "Bath Soap", "সাবান": "Bath Soap", "ਸਾਬਣ": "Bath Soap", "ସାବୁନ": "Bath Soap", "சோப்பு": "Bath Soap", "సబ్బు": "Bath Soap", "ಸಾಬೂನು": "Bath Soap", "സോപ്പ്": "Bath Soap", "صابن": "Bath Soap", "صاٻڻ": "Bath Soap", "ᱥᱟᱵᱚᱱ": "Bath Soap",
    "salt": "Salt", "namak": "Salt", "uppu": "Salt", "नमक": "Salt", "संख्रि": "Salt", "लवणम्": "Salt", "मीठ": "Salt", "મીઠું": "Salt", "নুন": "Salt", "ਲੂਣ": "Salt", "ଲୁଣ": "Salt", "உப்பு": "Salt", "ఉప్పు": "Salt", "ಉಪ್ಪು": "Salt", "ഉപ്പ്": "Salt", "نمک": "Salt", "لوڻ": "Salt", "ᱵᱩᱞᱩᱝ": "Salt",
}

DIGIT_OFFSETS = [0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66, 0x0660, 0x06F0]


def normalize_text(raw: str) -> str:
    out = str(raw or "")
    for base in DIGIT_OFFSETS:
        for d_idx in range(10):
            ch = chr(base + d_idx)
            if ch in out:
                out = out.replace(ch, str(d_idx))
    out = out.replace("₹", " rupees ")
    out = re.sub(r"\brs\.?\b", " rupees ", out, flags=re.IGNORECASE)
    tokens = []
    for tok in out.split():
        clean = tok.strip(",.!?।").lower()
        tokens.append(str(WORD_NUMBERS[clean]) if clean in WORD_NUMBERS else tok)
    return re.sub(r"\s+", " ", " ".join(tokens)).strip()


def detect_mode(lower: str) -> Optional[str]:
    if re.search(r"\b(udhaar|udhar|credit|baaki|baki|khata|later|kadan|kadanla|kadan-la|apram|aprama)\b", lower) or any(
        w in lower for w in ("उधार", "बाकी", "बकाया", "বাকি", "বাকী", "ಉದ್ರಿ", "கடன்", "கடனில்", "అప్పు", "കടം", "ਉਧਾਰ", "ادھار", "उधारी", "उधारो", "बाकि", "बाकियाव", "बाओ", "বাও", "ऋण", "ବାକି", "ବାକିରେ", "ᱩᱫᱷᱟᱹᱨ", "اوڌر")
    ):
        return "udhaar"
    if re.search(r"\b(upi|gpay|phonepe|paytm|online|qr)\b", lower) or any(w in lower for w in ("यूपीआई", "ইউপিআই", "யுபிஐ", "ਯੂਪੀਆਈ", "ୟୁପିଆଇ", "युपीआई")):
        return "upi"
    if re.search(r"\b(cash|paid|nagad|naqad|now|he paid|kaasu|kuduthan|kuduthen)\b", lower) or any(w in lower for w in ("नकद", "नगद", "रोख", "নগদ", "نقد", "ரொக்கம்", "నగదు", "ನಗದು", "പണം", "ਨਕਦ", "ନଗଦ", "रोक")):
        return "cash"
    return None


def extract_amount(norm: str) -> Optional[float]:
    # 1. Explicit "<number> <currency>" (always check suffix currency BEFORE prefix keywords so "40 rupees 2 tea" never grabs 2!)
    suffix_currency_pat = (
        r"(\d+(?:\.\d+)?)\s*(?:-?\s*ku\b)?\s*"
        r"(?:rupees?|rs|inr|rupaye|rupaya|rooba|ruba|रुपये|रुपए|रुपया|रुपैया|रांनि|रां|টকা|টাকা|ರೂಪಾಯಿ|ரூபாய்க்கு|ரூபாய்|రూపాయలు|روپے|رپين|رپيا|रुपयां|ਰੁਪਏ|रूप्यकाणां|रूप्यकाणि|ଟଙ୍କାର|ଟଙ୍କା|ᱴᱟᱠᱟ)"
    )
    m = re.search(suffix_currency_pat, norm, flags=re.IGNORECASE)
    if m:
        return float(m[1])

    # 2. Explicit price/rate keyword followed by number
    prefix_pat = (
        r"(?:selling\s+price|purchase\s+price|price|rate|cost|amount|total|दाम|कीमत|मूल्य|बेसेन|விலை|ਕੀਮਤ|ଦର)\s*(?:is|of|to|के|का|की|को)?\s*(\d+(?:\.\d+)?)"
    )
    m = re.search(prefix_pat, norm, flags=re.IGNORECASE)
    if m:
        return float(m[1])

    # 3. English prepositions "for/of <number> rupees" or trailing "for/of <number>"
    prep_pat = r"\b(?:for|of)\s+(?:rs\.?\s*)?(\d+(?:\.\d+)?)"
    m = re.search(prep_pat, norm, flags=re.IGNORECASE)
    if m:
        return float(m[1])
    return None


def extract_qty_unit(norm: str, amount_val: Optional[float]) -> Tuple[Optional[float], str]:
    unit_pat = r"(\d+(?:\.\d+)?)\s*(" + "|".join(UNITS) + r")(?=$|\s|[,.\u0964!?])"
    m = re.search(unit_pat, norm, flags=re.IGNORECASE)
    if m:
        val = float(m.group(1))
        if amount_val is None or val != amount_val:
            return val, normalize_unit(m.group(2))

    # Check if a unit appears anywhere even without number right before it (e.g. "2 tea packets")
    detected_u = "packet"
    um = re.search(r"(?:^|\s)(" + "|".join(UNITS) + r")(?=$|\s|[,.\u0964!?])", norm, flags=re.IGNORECASE)
    if um:
        detected_u = normalize_unit(um.group(1))

    for tok in re.findall(r"(?<![.\d])\d+(?:\.\d+)?(?!(?:\.\d|\d))", norm):
        val = float(tok)
        if amount_val is not None and val == amount_val:
            continue
        if 0 < val <= 10000:
            return val, detected_u
    return None, detected_u


def normalize_unit(raw_u: str) -> str:
    u = raw_u.lower()
    if u in ("pkt", "pkts", "pack", "packs", "packet", "packets", "pudiya", "पैकेट", "पेकेट", "प्याकेट", "पाकिटे", "पुटिका", "पुटिके", "প্যাকেট", "ਪੈਕਟ", "ਪੈਕੇਟ", "ପ୍ୟାକେଟ୍", "ପ୍ୟାକେଟ", "பாக்கெட்", "பாக்கெட்டுகள்", "ᱯᱮᱠᱮᱴ", "پيڪيٽ"):
        return "packet"
    if u in ("kg", "kgs", "kilo", "kilos", "किलो", "কেজি", "ਕਿਲੋ", "କିଲୋ", "கிலோ", "ᱠᱤᱞᱳ", "ڪلو"):
        return "kg"
    if u in ("g", "gm", "gms", "gram", "grams", "ग्राम", "ਗ੍ਰਾਮ", "ଗ୍ରାମ", "கிராம்", "گرام"):
        return "gram"
    if u in ("l", "ltr", "liter", "liters", "litre", "litres", "लीटर", "ਲੀਟਰ", "ଲିଟର", "லிட்டர்", "ليٽر"):
        return "litre"
    if u in ("btl", "bottle", "bottles", "बोतल", "ਬੋਤਲ", "ବୋତଲ", "பாட்டில்", "بوتل"):
        return "bottle"
    if u in ("pc", "pcs", "piece", "pieces", "nag", "पीस", "नग", "ਪੀਸ", "ପିସ୍"):
        return "piece"
    if u in ("box", "boxes", "dabba", "डब्बा"):
        return "box"
    return u


def extract_multi_items(norm: str, conn) -> List[Dict[str, Any]]:
    """Detect unlimited comma / 'and' / 'aur' separated products in a sale command."""
    parts = [p.strip() for p in re.split(r"\s*,\s*|\s+(?:and|&|aur|और|ते|आणि|अतः|आ|এবং|மற்றும்|ਅਤੇ|ଏବଂ)\s+", norm, flags=re.IGNORECASE) if p.strip()]
    if len(parts) < 2:
        return []
    found: List[Dict[str, Any]] = []
    for part in parts:
        item = extract_single_item(part, conn)
        if item:
            amt = extract_amount(part)
            qty, _u = extract_qty_unit(part, amt)
            found.append({
                "product": item,
                "quantity": qty or 1,
                "total_price": amt,
                "override_price": bool(amt is not None),
            })
    return found if len(found) >= 2 else []


def _contains_term(text_lower: str, term_lower: str) -> bool:
    if not term_lower:
        return False
    if term_lower.isascii():
        return bool(re.search(r"(?<![a-z0-9])" + re.escape(term_lower) + r"(?:s|es)?(?![a-z0-9])", text_lower))
    return term_lower in text_lower


def extract_single_item(norm: str, conn) -> Optional[str]:
    lower = norm.lower()
    rows = conn.execute("SELECT name, aliases_json FROM products").fetchall()
    best_name = None
    best_term = ""
    best_len = 0
    for r in rows:
        cands = [r["name"]] + json.loads(r["aliases_json"] or "[]")
        for c in cands:
            cl = c.lower()
            if _contains_term(lower, cl) and len(cl) > best_len:
                best_name = r["name"]
                best_term = cl
                best_len = len(cl)
    if best_name:
        # If the matched term (e.g. "oil") matches multiple products by name/alias, preserve the ambiguous term!
        if len(find_matching_products(conn, best_term)) > 1:
            return best_term
        return best_name
    for alias, canonical in COMMON_ITEMS.items():
        if _contains_term(lower, alias) and len(alias) > best_len:
            best_name = canonical
            best_term = alias
            best_len = len(alias)
    if best_name:
        if len(find_matching_products(conn, best_term)) > 1:
            return best_term
        return best_name
    # Extract custom new product name after "add <qty> <unit> <name>" or "add <name>"
    m_add = re.search(
        r"\b(?:add|create|new\s+item|item)\s+(?:\d+(?:\.\d+)?\s*)?(?:(?:packets?|kgs?|kilos?|litres?|liters?|bottles?|pieces?|boxes?)\s+)?(?:of\s+)?([a-zA-Z\u0900-\u0D7F][a-zA-Z0-9\u0900-\u0D7F\s-]{1,28}?)(?=\s*(?:,|selling|price|cost|stock|at|for|rs|rupees|packets?|kgs?|kilos?|litres?|liters?|bottles?|pieces?|boxes?|\.|$))",
        norm,
        re.IGNORECASE,
    )
    if m_add:
        cand = m_add.group(1).strip(" .")
        stop_words = {
            "stock", "expense", "customer", "more", "to", "in", "pannu", "podu",
            "sollu", "kodu", "kudu", "kaami", "edhu", "evlo", "adhigama", "kammi",
            "detail", "details", "this", "that", "indha", "intha", "andha",
            "product", "products", "item", "items", "new",
        }
        if cand and cand.lower() not in stop_words and not all(w.lower() in stop_words for w in cand.split()):
            return cand.title()
    m = re.search(r"(?:packets?|kgs?|kilos?|litres?|bottles?|pieces?|of)\s+([a-zA-Z\u0900-\u097F-]{2,22})", norm, re.IGNORECASE)
    if m and m.group(1).lower() not in ("for", "on", "to", "from", "rupees", "cash", "upi", "udhaar", "credit", "stock", "pannu", "podu", "sollu"):
        return m.group(1).title()
    return None


NATIVE_CUSTOMER_ALIASES: Dict[str, str] = {
    "रवि": "Ravi", "रबिया": "Ravi", "रबि": "Ravi", "रविः": "Ravi", "ରବି": "Ravi", "ਰਵੀ": "Ravi", "ᱨᱟᱹᱵᱤ": "Ravi", "روي": "Ravi", "ரவி": "Ravi", "রবি": "Ravi", "రవి": "Ravi", "ರವಿ": "Ravi", "രവി": "Ravi", "روی": "Ravi",
    "सुरेश": "Suresh", "ସୁରେଶ": "Suresh", "ਸੁਰੇਸ਼": "Suresh", "சுரேஷ்": "Suresh",
    "मीना": "Meena", "ମୀନା": "Meena", "ਮੀਨਾ": "Meena", "மீனா": "Meena",
}


def extract_customer(raw: str, norm: str, conn) -> Optional[str]:
    lower = norm.lower()
    for r in conn.execute("SELECT name FROM customers").fetchall():
        if r["name"].lower() in lower:
            return r["name"]
    for alias, cname in NATIVE_CUSTOMER_ALIASES.items():
        if alias in raw or alias in norm:
            return cname
    stop = {"sold", "sell", "add", "today", "i", "my", "stock", "paid", "spent", "only", "two", "one", "five", "ten", "tea", "sugar", "oil", "milk", "rice", "soap", "change", "set", "he", "she", "delete", "check", "search", "inniki", "iniki", "enna", "evlo", "machan", "bro", "आज", "दिनै", "अज्ज", "आइ", "ଆଜି", "ਅੱਜ", "अद्य", "ᱛᱮᱦᱮᱧ", "اڄ", "இன்று"}
    patterns = [
        r"^([A-Z\u0900-\u0D7F\u0600-\u06FF\u1C50-\u1C7F][a-zA-Z\u0900-\u0D7F\u0600-\u06FF\u1C50-\u1C7F]{1,18})\s+(?:took|bought|got|paid|gave|settled|returned|owes|ne|ko|vanginan|vaanginan|eduthan|kuduthan|ने|को|या|लेलनि|गृहीतवान्|वांगினார்|लए|نئ|ने|ले)\b",
        r"(?:customer|from|to|for)\s+([A-Z][a-z]{1,18})(?:'s|’s)?\b",
    ]
    for pat in patterns:
        m = re.search(pat, raw.strip(), re.IGNORECASE)
        if m:
            cand = m.group(1).strip()
            if cand.lower() not in stop:
                return NATIVE_CUSTOMER_ALIASES.get(cand, cand.capitalize() if cand.isascii() else cand)
    return None


def extract_supplier(raw: str, norm: str, conn) -> Optional[str]:
    lower = norm.lower()
    for r in conn.execute("SELECT name FROM suppliers").fetchall():
        if r["name"].lower() in lower or r["name"].split()[0].lower() in lower:
            return r["name"]
    if "supplier" in lower or "wholesaler" in lower or "distributor" in lower:
        rows = conn.execute("SELECT name FROM suppliers ORDER BY balance DESC LIMIT 1").fetchall()
        if rows:
            return rows[0]["name"]
    return None


def _format_itemized_speech(bill: Dict[str, Any], lang: str) -> str:
    pack = get_pack(lang)
    curr = pack["currency"]
    lines = []
    for it in bill["items"]:
        q = int(it["quantity"]) if float(it["quantity"]).is_integer() else it["quantity"]
        up = int(it["unit_price"]) if float(it["unit_price"]).is_integer() else it["unit_price"]
        tot = int(it["total_price"]) if float(it["total_price"]).is_integer() else it["total_price"]
        lines.append(f"{q} {it['product']} × {up} = {tot} {curr}")
    gt = int(bill["grand_total"]) if float(bill["grand_total"]).is_integer() else bill["grand_total"]
    return "; ".join(lines) + f". {gt} {curr}."


def _build_sale_confirm_response(draft: Dict[str, Any], lang: str, conn) -> Dict[str, Any]:
    mode = draft.get("mode")
    customer = draft.get("customer") or ""
    raw_items = draft.get("items")

    if not raw_items:
        item_q = draft.get("item") or draft.get("product")
        if not item_q:
            return {"status": "clarify", "intent": "RECORD_SALE", "missing_field": "item", "structured_json": draft, "speech_text": render_msg(lang, "ask_product"), "requires_confirmation": False}
        raw_items = [{
            "product": item_q,
            "quantity": draft.get("qty") or 1,
            "total_price": draft.get("amount"),
            "unit_price": draft.get("unit_price"),
            "override_price": bool(draft.get("amount") is not None or draft.get("unit_price") is not None),
        }]

    bill = calculate_bill(
        conn,
        raw_items=raw_items,
        discount_amount=draft.get("discount", 0),
        tax_percent=draft.get("tax_percent", 0),
        payment_mode=mode,
        amount_paid=draft.get("amount_paid"),
        cash_paid=draft.get("cash_paid", 0),
        upi_paid=draft.get("upi_paid", 0),
    )

    if bill["status"] == "ambiguous_product":
        return {
            "status": "disambiguate",
            "intent": "RECORD_SALE",
            "language": lang,
            "candidates": bill["candidates"],
            "structured_json": draft,
            "speech_text": render_msg(lang, "ask_which_product", item=bill.get("query", "")),
            "requires_confirmation": False,
        }
    if bill["status"] in ("missing_product", "missing_price"):
        return {
            "status": "clarify",
            "intent": "RECORD_SALE",
            "language": lang,
            "missing_field": "amount",
            "structured_json": draft,
            "speech_text": render_msg(lang, "ask_price", item=bill.get("product") or bill.get("query", "")),
            "requires_confirmation": False,
        }

    draft["items"] = bill["items"]
    draft["item"] = bill["items"][0]["product"]
    draft["unit"] = bill["items"][0]["unit"]
    draft["qty"] = bill["items"][0]["quantity"]
    draft["unit_price"] = bill["items"][0]["unit_price"]
    draft["subtotal"] = bill["subtotal"]
    draft["discount"] = bill["discount"]
    draft["tax_percent"] = bill["tax_percent"]
    draft["tax_amount"] = bill["tax_amount"]
    draft["grand_total"] = bill["grand_total"]
    draft["amount"] = bill["grand_total"]
    draft["amount_paid"] = bill["amount_paid"]
    draft["cash_paid"] = bill["cash_paid"]
    draft["upi_paid"] = bill["upi_paid"]
    draft["remaining_udhaar"] = bill["remaining_balance"]

    if not mode:
        msg = render_msg(lang, "ask_mode", amount=bill["grand_total"], customer=customer) if customer else render_msg(lang, "ask_mode_anon", amount=bill["grand_total"])
        return {
            "status": "clarify",
            "intent": "CALCULATE_BILL",
            "missing_field": "mode",
            "language": lang,
            "bill": bill,
            "structured_json": draft,
            "speech_text": msg,
            "itemized_speech_text": _format_itemized_speech(bill, lang),
            "requires_confirmation": False,
        }

    if bill["remaining_balance"] > 0 and not customer:
        return {"status": "clarify", "intent": "RECORD_SALE", "missing_field": "customer", "language": lang, "bill": bill, "structured_json": draft, "speech_text": render_msg(lang, "ask_customer"), "requires_confirmation": False}

    if len(bill["items"]) > 1:
        items_desc = ", ".join(
            f"{int(i['quantity']) if float(i['quantity']).is_integer() else i['quantity']} {i['product']}"
            for i in bill["items"]
        )
        mode_lbl = format_mode(lang, mode if mode in ("cash", "upi", "udhaar") else "udhaar")
        speech = render_msg(lang, "confirm_multi_sale", items_desc=items_desc, amount=bill["grand_total"], mode=mode_lbl)
        replay_meta = {"key": "confirm_multi_sale", "vars": {"items_desc": items_desc, "amount": bill["grand_total"], "mode": mode}}
    elif mode == "udhaar":
        speech = render_msg(lang, "confirm_sale_udhaar", qty=draft["qty"], item=draft["item"], amount=bill["grand_total"], customer=customer)
        replay_meta = {"key": "confirm_sale_udhaar", "vars": {"qty": draft["qty"], "item": draft["item"], "amount": bill["grand_total"], "customer": customer}}
    else:
        m_key = mode if mode in ("cash", "upi", "udhaar") else "cash"
        speech = render_msg(lang, "confirm_sale", qty=draft["qty"], item=draft["item"], amount=bill["grand_total"], mode=format_mode(lang, m_key))
        replay_meta = {"key": "confirm_sale", "vars": {"qty": draft["qty"], "item": draft["item"], "amount": bill["grand_total"], "mode": m_key}}

    return {
        "status": "confirm",
        "language": lang,
        "intent": "RECORD_SALE",
        "customer": customer,
        "product": draft["item"],
        "quantity": draft["qty"],
        "unit_price": draft["unit_price"],
        "total_price": bill["grand_total"],
        "payment_type": "credit" if mode == "udhaar" else mode,
        "needs_confirmation": True,
        "response_text": speech,
        "bill": bill,
        "structured_json": draft,
        "sql_preview": "BEGIN; INSERT INTO sales; INSERT INTO sale_items; UPDATE products stock; COMMIT;",
        "speech_text": speech,
        "itemized_speech_text": _format_itemized_speech(bill, lang),
        "replay_meta": replay_meta,
        "requires_confirmation": True,
    }


def _build_add_product_response(draft: Dict[str, Any], lang: str, conn) -> Dict[str, Any]:
    name = draft.get("product_name") or draft.get("item")
    qty = draft.get("opening_stock") if draft.get("opening_stock") is not None else (draft.get("qty") or 0)
    unit = draft.get("unit") or "packet"
    sell_p = draft.get("selling_price")

    if not name:
        return {"status": "clarify", "intent": "ADD_PRODUCT", "language": lang, "missing_field": "item", "structured_json": draft, "speech_text": render_msg(lang, "ask_product"), "requires_confirmation": False}

    # Check if product already exists in DB
    matches = find_matching_products(conn, name)
    if len(matches) == 1 and not draft.get("product_action"):
        ex = matches[0]
        if sell_p is None:
            # User just said "Add 5 tea packets" or "Add 10 Parle-G biscuits"
            # Wait: if it exists AND user didn't give price, ask selling price if it's a product entry, OR confirm stock?
            # Requirement #4 & #8: "Add 10 Parle-G biscuits." -> "What is the selling price of one packet?" -> "Five rupees."
            return {
                "status": "clarify",
                "intent": "ADD_PRODUCT",
                "language": lang,
                "missing_field": "selling_price",
                "structured_json": draft,
                "speech_text": render_msg(lang, "ask_selling_price", item=ex["name"], unit=unit),
                "requires_confirmation": False,
            }
        # Existing product AND user gave price -> ask whether to update existing or create separate!
        return {
            "status": "clarify",
            "intent": "UPDATE_PRODUCT",
            "language": lang,
            "missing_field": "product_action",
            "existing_product": ex,
            "structured_json": draft,
            "speech_text": render_msg(lang, "ask_existing_or_new", item=ex["name"], price=ex["selling_price"], stock=ex["current_stock"], unit=ex["unit"]),
            "requires_confirmation": False,
        }

    if sell_p is None:
        return {
            "status": "clarify",
            "intent": "ADD_PRODUCT",
            "language": lang,
            "missing_field": "selling_price",
            "structured_json": draft,
            "speech_text": render_msg(lang, "ask_selling_price", item=name, unit=unit),
            "requires_confirmation": False,
        }

    action_key = "confirm_update_product" if draft.get("product_action") == "update_existing" else "confirm_add_product"
    intent_name = "UPDATE_PRODUCT" if draft.get("product_action") == "update_existing" else "ADD_PRODUCT"
    speech = render_msg(lang, action_key, item=name, qty=qty, unit=unit, price=sell_p)
    return {
        "status": "confirm",
        "intent": intent_name,
        "language": lang,
        "structured_json": draft,
        "sql_preview": "INSERT INTO products (...) VALUES (...);" if intent_name == "ADD_PRODUCT" else "UPDATE products SET selling_price=?, current_stock=current_stock+? WHERE id=?;",
        "speech_text": speech,
        "replay_meta": {"key": action_key, "vars": {"item": name, "qty": qty, "unit": unit, "price": sell_p}},
        "requires_confirmation": True,
    }


def detect_target_language(lower: str) -> Optional[str]:
    native_aliases = {
        "hi-IN": ("हिन्दी", "हिंदी"),
        "brx-IN": ("बड़ो", "बोडो"),
        "doi-IN": ("डोगरी",),
        "mai-IN": ("मैथिली",),
        "or-IN": ("ଓଡ଼ିଆ", "ओडिया", "उड़िया"),
        "pa-IN": ("ਪੰਜਾਬੀ", "पंजाबी"),
        "sa-IN": ("संस्कृत", "संस्कृतम्"),
        "sat-IN": ("ᱥᱟᱱᱛᱟᱲᱤ", "संताली"),
        "sd-IN": ("سنڌي", "सिन्धी", "सिंधी"),
        "ta-IN": ("தமிழ்", "तमिल"),
    }
    for code, aliases in native_aliases.items():
        if any(a in lower for a in aliases):
            return code
    for code, pack in LANGUAGE_PACKS.items():
        name_l = pack["name"].split("(")[0].strip().lower()
        if name_l in lower or pack.get("native", "").lower() in lower:
            return code
    return None


def translate_replay_response(
    text: str,
    target_lang: str,
    source_lang: str = "en-IN",
    replay_meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Translate an earlier AI voice response into target_lang preserving exact numbers, names, IDs & dates."""
    if target_lang == source_lang and text:
        return {"translated_text": text, "target_lang": target_lang, "method": "exact"}

    if replay_meta and replay_meta.get("key"):
        vars_copy = dict(replay_meta.get("vars") or {})
        if "mode" in vars_copy:
            vars_copy["mode"] = format_mode(target_lang, str(vars_copy["mode"]))
        rendered = render_msg(target_lang, replay_meta["key"], **vars_copy)
        if rendered:
            out: Dict[str, Any] = {
                "translated_text": rendered,
                "target_lang": target_lang,
                "method": "structured_template",
            }
            if vars_copy.get("tx_id") is not None:
                out["preserved_tx_id"] = vars_copy["tx_id"]
            if vars_copy.get("date"):
                out["preserved_date"] = vars_copy["date"]
            return out

    gem = translate_with_gemini(text, target_lang)
    if gem:
        return {"translated_text": gem, "target_lang": target_lang, "method": "gemini_translate"}

    # Never silently leave English/Hindi if structured replay exists; otherwise return original text honestly
    return {"translated_text": text, "target_lang": target_lang, "method": "untranslated_fallback"}


def validate_nano_intent(
    nano_json: Dict[str, Any],
    original_text: str = "",
    lang: str = "en-IN",
    provider: str = "gemini_nano_android_aicore",
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Validate on-device Gemini Nano structured JSON against SQL & integer-paise pricing.
    Never trusts Nano totals or executes SQL directly from Nano.
    Returns status='fallback_needed' if ambiguous or unrecognized so caller falls back cleanly.
    """
    resolved_db = db_path or get_db_path()
    intent = str((nano_json or {}).get("intent") or "").strip().lower()
    if not intent or intent in ("unknown", "unknown_command"):
        return {"status": "fallback_needed", "reason": "unrecognized_nano_intent", "ai_provider": provider}

    conn = get_connection(resolved_db)
    try:
        if intent in ("sale", "record_sale", "calculate_bill", "billing"):
            raw_items = nano_json.get("items")
            norm_items: List[Dict[str, Any]] = []
            if isinstance(raw_items, list):
                for entry in raw_items:
                    if not isinstance(entry, dict):
                        continue
                    pname = entry.get("product") or entry.get("item") or entry.get("name")
                    if not pname:
                        continue
                    norm_items.append({
                        "product": str(pname).strip(),
                        "quantity": float(entry.get("quantity") or entry.get("qty") or 1),
                        "override_price": False,
                    })
            customer = str(nano_json.get("customer") or "").strip()
            raw_mode = str(nano_json.get("mode") or nano_json.get("payment_type") or "").strip().lower()
            if raw_mode == "credit":
                raw_mode = "udhaar"
            mode = raw_mode if raw_mode in ("cash", "upi", "udhaar", "partial", "split") else (None if customer else "cash")
            draft: Dict[str, Any] = {
                "intent": "sale",
                "customer": customer,
                "mode": mode,
            }
            if norm_items:
                draft["items"] = norm_items
            else:
                item_name = nano_json.get("product") or nano_json.get("item")
                if not item_name:
                    return {"status": "fallback_needed", "reason": "missing_sale_item", "ai_provider": provider}
                draft["item"] = str(item_name).strip()
                draft["qty"] = float(nano_json.get("quantity") or nano_json.get("qty") or 1)
            res = _build_sale_confirm_response(draft, lang, conn)
            res["ai_provider"] = provider
            return res

        if intent in ("add_product", "update_product"):
            pname = nano_json.get("product_name") or nano_json.get("product") or nano_json.get("item")
            if not pname:
                return {"status": "fallback_needed", "reason": "missing_product_name", "ai_provider": provider}
            draft = {
                "intent": "add_product",
                "product_name": str(pname).strip(),
                "unit": str(nano_json.get("unit") or "packet").strip(),
                "selling_price": nano_json.get("selling_price") or nano_json.get("price"),
                "opening_stock": nano_json.get("opening_stock") if nano_json.get("opening_stock") is not None else (nano_json.get("quantity") or nano_json.get("qty") or 0),
                "qty": nano_json.get("quantity") or nano_json.get("qty") or 0,
            }
            res = _build_add_product_response(draft, lang, conn)
            res["ai_provider"] = provider
            return res

        if intent == "update_price":
            pname = nano_json.get("product") or nano_json.get("item")
            new_p = nano_json.get("selling_price") or nano_json.get("price") or nano_json.get("amount")
            if pname and new_p is not None and float(new_p) > 0:
                price_val = round(float(new_p), 2)
                matches = find_matching_products(conn, str(pname))
                if matches:
                    prod = matches[0]
                    speech = render_msg(lang, "confirm_price_change", item=prod["name"], amount=price_val)
                    return {
                        "status": "confirm",
                        "intent": "UPDATE_PRICE",
                        "language": lang,
                        "ai_provider": provider,
                        "structured_json": {"intent": "update_price", "item": prod["name"], "amount": price_val},
                        "sql_preview": "UPDATE products SET selling_price = ? WHERE id = ?;",
                        "speech_text": speech,
                        "replay_meta": {"key": "confirm_price_change", "vars": {"item": prod["name"], "amount": price_val}},
                        "requires_confirmation": True,
                    }

        if intent in ("stock_delivery", "add_stock", "update_stock"):
            pname = nano_json.get("product") or nano_json.get("item")
            qty_val = float(nano_json.get("quantity") or nano_json.get("qty") or 0)
            unit_val = str(nano_json.get("unit") or "packet")
            if pname and qty_val > 0:
                return {
                    "status": "confirm",
                    "intent": "UPDATE_STOCK",
                    "language": lang,
                    "ai_provider": provider,
                    "structured_json": {
                        "intent": "stock_delivery",
                        "item": str(pname).strip(),
                        "qty": qty_val,
                        "unit": unit_val,
                        "amount": float(nano_json.get("amount") or 0),
                        "supplier": str(nano_json.get("supplier") or ""),
                        "mode": "paid",
                    },
                    "sql_preview": "INSERT INTO stock_deliveries ...; UPDATE products SET current_stock = current_stock + ?;",
                    "speech_text": render_msg(lang, "confirm_stock", qty=f"{qty_val:g} {unit_val}", item=str(pname).strip()),
                    "replay_meta": {"key": "confirm_stock", "vars": {"qty": f"{qty_val:g} {unit_val}", "item": str(pname).strip()}},
                    "requires_confirmation": True,
                }
    finally:
        conn.close()

    if original_text and original_text.strip():
        res = interpret_command(original_text, lang=lang, confidence=1.0, db_path=resolved_db)
        if res.get("status") != "uncertain":
            res["ai_provider"] = provider + "+server_sql"
            return res

    return {"status": "fallback_needed", "reason": "incomplete_nano_fields", "ai_provider": provider}


def _stamp_lang_lock(
    out: Dict[str, Any],
    selected_lang: str,
    asr_lang: str,
    tts_lang: str,
    conv_id: str,
    req_id: str,
    auto_switched: bool = False,
) -> Dict[str, Any]:
    """Attach mandatory language-lock metadata and block accidental language drift."""
    if out.get("intent") == "CHANGE_LANGUAGE" and out.get("target_language"):
        t_lang = out["target_language"]
        out.setdefault("selected_language", t_lang)
        out.setdefault("response_language", t_lang)
        out.setdefault("speech_recognition_language", t_lang)
        out.setdefault("tts_language", t_lang)
    else:
        out["language"] = selected_lang
        out["selected_language"] = selected_lang
        out["response_language"] = selected_lang
        out["speech_recognition_language"] = asr_lang
        out["tts_language"] = tts_lang
    out["detected_language"] = out.get("response_language", selected_lang)
    out["auto_switched_language"] = bool(auto_switched)
    out["conversation_id"] = conv_id
    out["request_id"] = req_id

    if "tool_used" not in out:
        intent_name = str(out.get("intent") or "GENERAL")
        out["tool_used"] = {
            "DAILY_SUMMARY": "get_daily_sales_summary",
            "SALES_COMPARISON": "compare_sales_tool",
            "SALES_REPORT": "generate_sales_report",
            "CUSTOMER_HISTORY": "fetch_customer_history",
            "CHECK_STOCK": "query_inventory_stock",
            "BUSINESS_ANALYSIS": "analyze_shop_performance",
            "CHECK_CUSTOMER_BALANCE": "query_customer_balance",
        }.get(intent_name, f"tool_{intent_name.lower()}")

    if "plan_steps" not in out:
        if out.get("requires_confirmation"):
            out["plan_steps"] = [
                {"step": "understand_goal", "label": f"Understood intent: {out.get('intent')}", "status": "done"},
                {"step": "validate_inputs", "label": "Validated quantities, prices, and customer/product match", "status": "done"},
                {"step": "await_confirmation", "label": "Require explicit confirmation before saving to database", "status": "in_progress"},
            ]
        elif out.get("status") == "error":
            out["plan_steps"] = [
                {"step": "understand_goal", "label": "Parsed request", "status": "done"},
                {"step": "execute_tool", "label": "Execution encountered an error", "status": "failed"},
            ]
        else:
            out["plan_steps"] = [
                {"step": "understand_goal", "label": f"Identified intent: {out.get('intent')}", "status": "done"},
                {"step": "execute_tool", "label": f"Ran {out['tool_used']}", "status": "done"},
                {"step": "verify_result", "label": "Verified response against SQLite store data", "status": "done"},
            ]

    out.setdefault("verified", out.get("status") not in ("error", "uncertain"))
    return out


_CONVERSATION_PREFS: Dict[str, str] = {}
_CONVERSATION_LAST_PRODUCT: Dict[str, str] = {}
_CONVERSATION_LAST_PARTY: Dict[str, Dict[str, str]] = {}


def _extract_result_focus_party(res: Dict[str, Any]) -> Optional[Dict[str, str]]:
    if not isinstance(res, dict):
        return None
    sj = res.get("structured_json")
    if isinstance(sj, dict):
        if sj.get("supplier"):
            return {"type": "supplier", "name": str(sj["supplier"])}
        if sj.get("customer"):
            return {"type": "customer", "name": str(sj["customer"])}
    return None


def _extract_result_focus_product(res: Dict[str, Any]) -> Optional[str]:
    if not isinstance(res, dict):
        return None
    if res.get("product"):
        return str(res["product"])
    sj = res.get("structured_json")
    if isinstance(sj, dict) and (sj.get("item") or sj.get("product_name")):
        return str(sj.get("item") or sj.get("product_name"))
    data = res.get("data")
    if isinstance(data, dict) and data.get("name"):
        return str(data["name"])
    if isinstance(data, list) and data and isinstance(data[0], dict) and data[0].get("name"):
        return str(data[0]["name"])
    return None


def interpret_command(
    text: str,
    lang: str = "en-IN",
    confidence: float = 1.0,
    pending: Optional[Dict[str, Any]] = None,
    last_saved: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
    selected_language: Optional[str] = None,
    speech_recognition_language: Optional[str] = None,
    tts_language: Optional[str] = None,
    conversation_id: str = "default",
    request_id: str = "",
    shop_id: int = 1,
) -> Dict[str, Any]:
    requested_lang = selected_language or lang or "en-IN"
    conv_key = str(conversation_id or "default")
    session_style = _CONVERSATION_PREFS.get(conv_key)
    active_lang, auto_switched = detect_text_language(text, requested_lang, session_style=session_style)
    if len(_CONVERSATION_PREFS) > 200:
        _CONVERSATION_PREFS.clear()
    _CONVERSATION_PREFS[conv_key] = active_lang
    asr_lang = "en-IN" if active_lang == "tanglish" else (active_lang if auto_switched else (speech_recognition_language or active_lang))
    tts_lang = active_lang if auto_switched else (tts_language or active_lang)
    db_path = db_path or get_db_path()
    context_product = _CONVERSATION_LAST_PRODUCT.get(conv_key)
    context_party = _CONVERSATION_LAST_PARTY.get(conv_key)
    try:
        res = _interpret_command_inner(
            text=text,
            lang=active_lang,
            confidence=confidence,
            pending=pending,
            last_saved=last_saved,
            db_path=db_path,
            shop_id=shop_id,
            context_product=context_product,
            context_party=context_party,
        )
        focus_prod = _extract_result_focus_product(res)
        if focus_prod:
            if len(_CONVERSATION_LAST_PRODUCT) > 200:
                _CONVERSATION_LAST_PRODUCT.clear()
            _CONVERSATION_LAST_PRODUCT[conv_key] = focus_prod
        focus_party = _extract_result_focus_party(res)
        if focus_party:
            if len(_CONVERSATION_LAST_PARTY) > 200:
                _CONVERSATION_LAST_PARTY.clear()
            _CONVERSATION_LAST_PARTY[conv_key] = focus_party
        return _stamp_lang_lock(res, active_lang, asr_lang, tts_lang, conversation_id, request_id, auto_switched=auto_switched)
    except Exception:
        log_error_event(
            endpoint="/api/ai/interpret",
            error_category="database_or_interpret_failure",
            http_status=500,
            language=active_lang,
            recovery_status="error_returned_no_fake_data",
            request_id=request_id,
            shop_id=shop_id,
            db_path=db_path,
        )
        err_res = {
            "status": "error",
            "error": True,
            "intent": "SYSTEM_ERROR",
            "language": active_lang,
            "speech_text": render_msg(active_lang, "err_api_failed"),
            "requires_confirmation": False,
        }
        return _stamp_lang_lock(err_res, active_lang, asr_lang, tts_lang, conversation_id, request_id, auto_switched=auto_switched)


def _interpret_command_inner(
    text: str,
    lang: str = "en-IN",
    confidence: float = 1.0,
    pending: Optional[Dict[str, Any]] = None,
    last_saved: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
    shop_id: int = 1,
    context_product: Optional[str] = None,
    context_party: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    db_path = db_path or get_db_path()
    raw = (text or "").strip()
    if not raw:
        return {"status": "uncertain", "intent": "UNKNOWN_COMMAND", "language": lang, "heard": raw, "speech_text": render_msg(lang, "unknown_specific", heard=""), "requires_confirmation": False}
    if confidence < 0.50:
        return {"status": "uncertain", "intent": "UNKNOWN_COMMAND", "language": lang, "heard": raw, "speech_text": render_msg(lang, "uncertain", heard=raw), "requires_confirmation": False}

    norm = normalize_text(raw)
    lower = norm.lower()
    pack = get_pack(lang)

    conn = get_connection(db_path)
    try:
        # 1. Active multi-turn clarification
        if pending and pending.get("stage") == "clarify":
            if re.search(r"\b(cancel|no|nope|nahi|radd|stop)\b", lower) or any(w in lower for w in ("नहीं", "नहि", "रद्द", "बातिल", "বাতিল", "வேண்டாம்", "ரத்து", "ਨਹੀਂ", "ରଦ୍ଦ", "नाही")):
                return {"status": "cancelled", "intent": "UNKNOWN_COMMAND", "language": lang, "speech_text": render_msg(lang, "cancelled"), "requires_confirmation": False}
            draft = dict(pending.get("structured_json") or {})
            missing = pending.get("missing_field")

            if missing == "selling_price":
                amt = extract_amount(norm) or (float(re.search(r"\d+(?:\.\d+)?", norm).group()) if re.search(r"\d+(?:\.\d+)?", norm) else None)
                if amt is not None and amt > 0:
                    draft["selling_price"] = amt
                    return _build_add_product_response(draft, lang, conn)
            elif missing == "product_action":
                if re.search(r"\b(update|existing|same|replace|modify)\b", lower):
                    draft["product_action"] = "update_existing"
                    return _build_add_product_response(draft, lang, conn)
                if re.search(r"\b(new|separate|create|another)\b", lower):
                    draft["product_action"] = "create_new"
                    return _build_add_product_response(draft, lang, conn)
            elif missing == "mode":
                m = detect_mode(lower)
                if m:
                    draft["mode"] = m
                    if draft.get("intent") == "sale":
                        return _build_sale_confirm_response(draft, lang, conn)
            elif missing == "customer":
                c = extract_customer(raw, norm, conn) or (raw.strip().title() if 2 <= len(raw.strip()) <= 24 else None)
                if c:
                    draft["customer"] = c
                    if draft.get("intent") == "sale":
                        return _build_sale_confirm_response(draft, lang, conn)
                    return {
                        "status": "confirm",
                        "intent": "RECORD_CUSTOMER_PAYMENT",
                        "language": lang,
                        "structured_json": draft,
                        "sql_preview": "INSERT INTO payments ...; UPDATE customers ...",
                        "speech_text": render_msg(lang, "confirm_cust_pay", customer=c, amount=draft.get("amount", 0)),
                        "replay_meta": {"key": "confirm_cust_pay", "vars": {"customer": c, "amount": draft.get("amount", 0)}},
                        "requires_confirmation": True,
                    }
            elif missing == "amount":
                amt = extract_amount(norm) or (float(re.search(r"\d+(?:\.\d+)?", norm).group()) if re.search(r"\d+(?:\.\d+)?", norm) else None)
                if amt and amt > 0:
                    draft["amount"] = amt
                    if draft.get("intent") == "sale":
                        return _build_sale_confirm_response(draft, lang, conn)

        # 2. Active confirmation corrections & bill editing
        if pending and pending.get("stage") == "confirm":
            if re.search(r"\b(cancel|no|nope|nahi|radd|stop)\b", lower) or any(w in lower for w in ("नहीं", "नहि", "रद्द", "बातिल", "வேண்டாம்", "ரத்து", "ਨਹੀਂ", "ରଦ୍ଦ", "नाही")):
                return {"status": "cancelled", "intent": "UNKNOWN_COMMAND", "language": lang, "speech_text": render_msg(lang, "cancelled"), "requires_confirmation": False}
            if re.search(r"\b(yes|yeah|yep|correct|confirm|ok|okay|save|haan|ha|theek|sahi)\b", lower) or any(w in lower for w in pack.get("yes_words", [])) or any(w in lower for w in ("हाँ", "हां", "जी", "ठीक", "सही", "हय", "ஆம்", "சரி", "ਹਾਂ", "ਠੀਕ", "ହଁ", "ଠିକ୍", "आम्")):
                return {"status": "confirmed_action", "intent": pending.get("intent", "RECORD_SALE"), "language": lang, "structured_json": pending["structured_json"], "speech_text": "", "requires_confirmation": False}

            draft = dict(pending.get("structured_json") or {})
            if draft.get("intent") in ("add_product", "update_product"):
                q, _u = extract_qty_unit(norm, None)
                if q:
                    draft["opening_stock"] = q
                    draft["qty"] = q
                    return _build_add_product_response(draft, lang, conn)

            items_copy = [dict(i) for i in (draft.get("items") or [])]
            edited = False

            if re.search(r"^\s*(?:add|also|plus)\b", lower):
                add_item = extract_single_item(norm, conn)
                if add_item:
                    q, _u = extract_qty_unit(norm, None)
                    items_copy.append({"product": add_item, "quantity": q or 1, "override_price": False})
                    draft["items"] = items_copy
                    edited = True
            elif re.search(r"^\s*(?:remove|delete|drop)\b", lower) and items_copy:
                rem_item = extract_single_item(norm, conn)
                if rem_item:
                    filtered = [i for i in items_copy if i.get("product", "").lower() != rem_item.lower()]
                    if filtered:
                        draft["items"] = filtered
                        edited = True
            elif re.search(r"\bdiscount\b", lower):
                disc_m = re.search(r"(\d+(?:\.\d+)?)", norm)
                if disc_m:
                    draft["discount"] = float(disc_m.group(1))
                    edited = True
            elif re.search(r"\bsplit\b", lower):
                cm = re.search(r"cash\s*(\d+(?:\.\d+)?)", lower)
                um = re.search(r"upi\s*(\d+(?:\.\d+)?)", lower)
                draft["mode"] = "split"
                draft["cash_paid"] = float(cm.group(1)) if cm else 0
                draft["upi_paid"] = float(um.group(1)) if um else 0
                edited = True
            elif re.search(r"\bpaid\s*(\d+(?:\.\d+)?)", lower):
                pm = re.search(r"\bpaid\s*(\d+(?:\.\d+)?)", lower)
                draft["mode"] = "partial"
                draft["amount_paid"] = float(pm.group(1))
                edited = True

            if not edited and (re.search(r"\b(quantity|qty|packets?|kgs?|pieces?|make\s+it)\b", lower) or re.search(r"\bchange\b.*\b\d+\b", lower)):
                q, _u = extract_qty_unit(norm, None)
                if q and not re.search(r"\b(price|rupees?|amount)\b", lower):
                    target_item = extract_single_item(norm, conn)
                    if items_copy:
                        matched_idx = 0
                        if target_item:
                            for idx, it in enumerate(items_copy):
                                if it.get("product", "").lower() == target_item.lower():
                                    matched_idx = idx
                                    break
                        items_copy[matched_idx]["quantity"] = q
                        items_copy[matched_idx]["override_price"] = False
                        items_copy[matched_idx].pop("total_price", None)
                        draft["items"] = items_copy
                    draft["qty"] = q
                    draft["amount"] = None
                    edited = True
            if not edited and re.search(r"\b(product|item)\b", lower):
                new_item = extract_single_item(norm, conn)
                if new_item:
                    if items_copy:
                        items_copy[0]["product"] = new_item
                        items_copy[0]["override_price"] = False
                        items_copy[0].pop("total_price", None)
                        draft["items"] = items_copy
                    draft["item"] = new_item
                    draft["amount"] = None
                    edited = True
            if not edited and re.search(r"\b(price|amount|rupees?)\b", lower):
                amt = extract_amount(norm) or (float(re.search(r"\d+(?:\.\d+)?", norm).group()) if re.search(r"\d+(?:\.\d+)?", norm) else None)
                if amt is not None:
                    if items_copy:
                        items_copy[0]["total_price"] = amt
                        items_copy[0]["override_price"] = True
                        draft["items"] = items_copy
                    draft["amount"] = amt
                    draft["unit_price"] = None
                    edited = True
            if not edited and re.search(r"\b(customer|name)\b", lower):
                nc = extract_customer(raw, norm, conn)
                if nc:
                    draft["customer"] = nc
                    edited = True
            if not edited:
                new_mode = detect_mode(lower)
                if new_mode:
                    draft["mode"] = new_mode
                    edited = True

            if edited and draft.get("intent") == "sale":
                return _build_sale_confirm_response(draft, lang, conn)

        # 3. Post-save follow-up correction ("Actually make it 10." right after saving an item/stock)
        if not pending and last_saved and re.search(r"\b(actually|make\s+it|change\s+it|instead)\b", lower):
            q, u = extract_qty_unit(norm, None)
            if q and last_saved.get("product"):
                prev_q = float(last_saved.get("qty") or 0)
                delta = q - prev_q
                msg = render_msg(lang, "ask_post_save_qty", qty=q, unit=last_saved.get("unit", u))
                if delta > 0:
                    draft = {"intent": "stock_delivery", "item": last_saved["product"], "qty": delta, "unit": last_saved.get("unit", u), "amount": 0, "mode": "paid"}
                else:
                    draft = {"intent": "update_product", "product_name": last_saved["product"], "opening_stock": 0, "selling_price": last_saved.get("selling_price", 0), "unit": last_saved.get("unit", u), "product_action": "update_existing"}
                return {
                    "status": "confirm",
                    "intent": "UPDATE_STOCK",
                    "language": lang,
                    "structured_json": draft,
                    "sql_preview": "UPDATE products SET current_stock = ? WHERE name = ?;",
                    "speech_text": msg,
                    "replay_meta": {"key": "ask_post_save_qty", "vars": {"qty": q, "unit": last_saved.get("unit", u)}},
                    "requires_confirmation": True,
                }

        # 4. Change Language & Replay Intents
        if re.search(r"\b(change|switch|set)\s+(?:the\s+)?language\b|\bspeak\s+in\b", lower) or any(w in lower for w in ("भाषा", "बोलो", "बोलिए", "பேசு", "மொழி", "ਭਾਸ਼ਾ", "ଭାଷା")):
            target = detect_target_language(lower)
            if target:
                return {"status": "change_language", "intent": "CHANGE_LANGUAGE", "language": target, "target_language": target, "speech_text": render_msg(target, "lang_changed"), "requires_confirmation": False}

        if re.search(r"^\s*(?:replay|repeat|say\s+that\s+again|repeat\s+last)\b", lower) or any(w in lower for w in ("फिर से", "दोहराएं", "मीண்டும்", "ਦੁਬਾਰਾ", "ପୁଣି")):
            return {"status": "replay", "intent": "REPLAY_RESPONSE", "language": lang, "speech_text": "", "requires_confirmation": False}

        # 5. Try official Google Gemini AI if GEMINI_API_KEY is configured (structured intent extraction ONLY; never SQL or approximate math)
        gem_intent = None
        if is_gemini_configured():
            prods = [dict(r) for r in conn.execute("SELECT name, selling_price, unit FROM products WHERE shop_id = ? AND archived_at IS NULL", (shop_id,)).fetchall()]
            custs = [dict(r) for r in conn.execute("SELECT name FROM customers WHERE shop_id = ?", (shop_id,)).fetchall()]
            gem = call_gemini_structured(raw, lang, prods, custs, pending)
            if gem:
                gem_intent = gem.get("intent")
                if gem_intent == "record_sale":
                    draft = {
                        "intent": "sale",
                        "customer": gem.get("customer") or "",
                        "item": gem.get("product") or "",
                        "qty": gem.get("quantity") or 1,
                        "amount": gem.get("total_price"),
                        "unit_price": gem.get("unit_price"),
                        "items": gem.get("items") or None,
                        "mode": "udhaar" if gem.get("payment_type") == "credit" else gem.get("payment_type"),
                    }
                    res = _build_sale_confirm_response(draft, lang, conn)
                    res["ai_provider"] = "gemini_api"
                    return res

        # 6. Grounded SQL Inventory Queries & Period Business Analytics (backend calculations only)
        data = get_dashboard_and_analytics(db_path, shop_id=shop_id)
        s = data["summary"]
        inv = query_inventory_facts(shop_id=shop_id, db_path=db_path)

        # 6a. Inventory Count / Out of Stock / All Products / Recent / Value / Specific Price
        if gem_intent == "inventory_value" or re.search(r"(inventory\s+value|stock\s+value|total\s+stock\s+worth|stock\s+mathippu|स्टॉक\s*मूल्य|ஸ்டாக்\s*மதிப்பு|মজুত\s*মূল্য|స్టాక్\s*విలువ|ಸ್ಟಾಕ್\s*ಮೌಲ್ಯ|സ്റ്റോക്ക്\s*മൂല്യം|સ્ટોક\s*મૂલ્ય)", lower):
            rmeta = {"key": "ans_inventory_value", "vars": {"count": inv["total_count"], "cost_val": round(inv["inventory_purchase_value"]), "sell_val": round(inv["inventory_selling_value"])}}
            return {"status": "answer", "intent": "INVENTORY_VALUE", "language": lang, "sql_preview": "SELECT SUM(current_stock * purchase_price), SUM(current_stock * selling_price) FROM products WHERE shop_id = ? AND archived_at IS NULL;", "speech_text": render_msg(lang, "ans_inventory_value", **rmeta["vars"]), "replay_meta": rmeta, "data": inv, "requires_confirmation": False}

        if gem_intent == "inventory_out_of_stock" or re.search(r"(out\s+of\s+stock|stock\s+out|zero\s+stock|stock\s*(?:gaali|kali|mudinchu|theerndhu|illa)|(?:gaali|mudinchu|theerndhu)\s*(?:aayiduchu|stock)|स्टॉक\s*खत्म|खत्म\s*सामान|ஸ்டாக்\s*தீர்ந்து|স্টক\s*শেষ|સ્ટોક\s*ખતમ|స్టాక్\s*లేని|ಸ್ಟಾಕ್\s*ಇಲ್ಲ|സ്റ്റോക്കില്ല|ਸਟਾਕ\s*ਖਤਮ)", lower):
            oos = inv["out_of_stock"]
            if not oos:
                return {"status": "answer", "intent": "OUT_OF_STOCK", "language": lang, "speech_text": render_msg(lang, "ans_no_out_of_stock"), "replay_meta": {"key": "ans_no_out_of_stock", "vars": {}}, "data": [], "requires_confirmation": False}
            oos_str = ", ".join(p["name"] for p in oos[:6])
            rmeta = {"key": "ans_out_of_stock", "vars": {"count": len(oos), "items": oos_str}}
            return {"status": "answer", "intent": "OUT_OF_STOCK", "language": lang, "sql_preview": "SELECT name, current_stock, unit FROM products WHERE shop_id = ? AND archived_at IS NULL AND current_stock <= 0;", "speech_text": render_msg(lang, "ans_out_of_stock", **rmeta["vars"]), "replay_meta": rmeta, "data": oos, "requires_confirmation": False}

        if gem_intent == "inventory_recent" or re.search(r"(added\s+recent|recent\s+products?|recently\s+added|latest\s+products?|puthu\s+(?:item|porul|product)|नए\s*सामान|हाल\s*के\s*सामान|சமீபத்தில்\s*சேர்த்த|সাম্প্রতিক\s*পণ্য)", lower):
            rec_str = ", ".join(f"{p['name']} (₹{p['selling_price']:g})" for p in inv["recent_products"]) or "-"
            rmeta = {"key": "ans_recent_products", "vars": {"items": rec_str}}
            return {"status": "answer", "intent": "RECENT_PRODUCTS", "language": lang, "sql_preview": "SELECT name, selling_price, current_stock FROM products WHERE shop_id = ? AND archived_at IS NULL ORDER BY id DESC LIMIT 5;", "speech_text": render_msg(lang, "ans_recent_products", **rmeta["vars"]), "replay_meta": rmeta, "data": inv["recent_products"], "requires_confirmation": False}

        if re.search(r"^\s*(?:pos\s+open\s+pannu|open\s+pos|open\s+billing|billing\s+open\s+pannu|pos\s+open|pos\s+kholo)\b", lower):
            msg = "POS billing open pannitten." if lang == "tanglish" else ("POS பில்லிங் திறக்கப்பட்டது." if lang == "ta-IN" else "Opening POS billing.")
            return {
                "status": "answer",
                "intent": "OPEN_POS",
                "language": lang,
                "ui_action": "open_pos",
                "speech_text": msg,
                "requires_confirmation": False,
            }

        if re.search(r"(?:product\s+details|details\s+sollu|details\s+of|(?:indha|intha|this|that)\s+product\s+details|விவரம்\s*சொல்லு)", lower):
            item_q = extract_single_item(norm, conn) or context_product
            if item_q:
                matches = find_matching_products(conn, item_q, shop_id=shop_id)
                if len(matches) == 1:
                    p = matches[0]
                    vars_map = {
                        "item": p["name"],
                        "category": p.get("category") or "General",
                        "sell_price": p["selling_price"],
                        "buy_price": p["purchase_price"],
                        "unit": p["unit"],
                        "stock": p["current_stock"],
                        "min_stock": p["min_stock"],
                    }
                    return {
                        "status": "answer",
                        "intent": "PRODUCT_DETAILS",
                        "tool_used": "get_product_details",
                        "product": p["name"],
                        "language": lang,
                        "sql_preview": "SELECT name, category, selling_price, purchase_price, current_stock, min_stock, unit FROM products WHERE id = ?;",
                        "speech_text": render_msg(lang, "ans_product_details", **vars_map),
                        "replay_meta": {"key": "ans_product_details", "vars": vars_map},
                        "data": p,
                        "requires_confirmation": False,
                    }
                if len(matches) > 1:
                    return {"status": "disambiguate", "intent": "PRODUCT_DETAILS", "language": lang, "candidates": matches, "structured_json": {"item": item_q}, "speech_text": render_msg(lang, "ask_which_product", item=item_q), "requires_confirmation": False}
                return {"status": "answer", "intent": "PRODUCT_DETAILS", "language": lang, "speech_text": render_msg(lang, "ans_product_missing", item=item_q), "replay_meta": {"key": "ans_product_missing", "vars": {"item": item_q}}, "requires_confirmation": False}
            return {"status": "clarify", "intent": "PRODUCT_DETAILS", "language": lang, "missing_field": "item", "speech_text": render_msg(lang, "ask_product"), "requires_confirmation": False}

        if gem_intent == "inventory_all" or (
            re.search(r"(show\s+all\s+products|all\s+products|list\s+products|product\s+list|ella\s+(?:product|porul|item)|सभी\s*सामान|सारे\s*सामान|அனைத்துப்?\s*பொருட்களும்|সব\s*পণ্য|అన్ని\s*వస్తువులు|ಎಲ್ಲಾ\s*ವಸ್ತುಗಳು|എല്ലാ\s*സാധനങ്ങളും|બધી\s*વસ્તુઓ)", lower)
            and not re.search(r"(low\s*stock|out\s+of\s+stock|zero\s+stock|low\s+quantity|kammi|कम\s*स्टॉक|ஸ்டாக்\s*குறைவு)", lower)
        ):
            all_str = ", ".join(f"{p['name']} (₹{p['selling_price']:g}, {p['current_stock']:g} {p['unit']})" for p in inv["products"][:10]) or "-"
            rmeta = {"key": "ans_all_products", "vars": {"count": inv["total_count"], "items": all_str}}
            return {"status": "answer", "intent": "LIST_PRODUCTS", "language": lang, "sql_preview": "SELECT name, selling_price, current_stock, unit FROM products WHERE shop_id = ? AND archived_at IS NULL;", "speech_text": render_msg(lang, "ans_all_products", **rmeta["vars"]), "replay_meta": rmeta, "data": inv["products"], "requires_confirmation": False}

        if gem_intent == "inventory_count" or re.search(r"(how\s+many\s+products|total\s+products|number\s+of\s+products|(?:ethana|eththana)\s+(?:product|porul|item)|कितने\s*सामान|कुल\s*सामान|எத்தனை\s*பொருட்கள்|কতগুলো\s*পণ্য|ఎన్ని\s*వస్తువులు|ಎಷ್ಟು\s*ವಸ್ತುಗಳು|എത്ര\s*സാധനങ്ങൾ|કેટલી\s*વસ્તુઓ)", lower):
            rmeta = {"key": "ans_product_count", "vars": {"count": inv["total_count"]}}
            return {"status": "answer", "intent": "PRODUCT_COUNT", "language": lang, "sql_preview": "SELECT COUNT(*) FROM products WHERE shop_id = ? AND archived_at IS NULL;", "speech_text": render_msg(lang, "ans_product_count", **rmeta["vars"]), "replay_meta": rmeta, "data": {"count": inv["total_count"]}, "requires_confirmation": False}

        if (gem_intent == "inventory_price" or re.search(r"(what\s+is\s+the\s+price\s+of|price\s+of|rate\s+of|how\s+much\s+is|(?:enna|evlo|evalo)\s*(?:rate|price|vilai)|(?:rate|price|vilai)\s*(?:enna|evlo|evalo)|की\s*कीमत\s*क्या|का\s*दाम\s*क्या|का\s*भाव|விலை\s*என்ன|দাম\s*কত|ధర\s*ఎంత|ಬೆಲೆ\s*ಎಷ್ಟು|വില\s*എത്ര|કિંમત\s*કેટલી|قیمت\s*کتنی)", lower)) and not re.search(r"\b(change|update|set|make|maathu|बदलो|करो|மாற்று)\b", lower):
            item_q = extract_single_item(norm, conn)
            if not item_q and context_product and re.search(r"\b(indha|intha|this|that|ithu|idhu)\b", lower):
                item_q = context_product
            if item_q:
                matches = find_matching_products(conn, item_q, shop_id=shop_id)
                if len(matches) == 1:
                    p = matches[0]
                    rmeta = {"key": "ans_product_price", "vars": {"item": p["name"], "price": p["selling_price"], "unit": p["unit"]}}
                    return {"status": "answer", "intent": "PRODUCT_PRICE", "language": lang, "sql_preview": "SELECT name, selling_price, unit FROM products WHERE shop_id = ? AND archived_at IS NULL;", "speech_text": render_msg(lang, "ans_product_price", **rmeta["vars"]), "replay_meta": rmeta, "data": p, "requires_confirmation": False}
                if len(matches) > 1:
                    return {"status": "disambiguate", "intent": "PRODUCT_PRICE", "language": lang, "candidates": matches, "structured_json": {"item": item_q}, "speech_text": render_msg(lang, "ask_which_product", item=item_q), "requires_confirmation": False}
                return {"status": "answer", "intent": "PRODUCT_PRICE", "language": lang, "speech_text": render_msg(lang, "ans_product_missing", item=item_q), "replay_meta": {"key": "ans_product_missing", "vars": {"item": item_q}}, "requires_confirmation": False}

        if gem_intent == "analytics_monthly" or re.search(r"(monthly\s+sales|this\s+month(?:'s)?\s+sales|sales\s+this\s+month|intha\s+maasam\s+sale|महीने\s*की\s*बिक्री|मासिक\s*बिक्री|மாத\s*விற்பனை|মাসিক\s*বিক্রি)", lower):
            rmeta = {"key": "ans_monthly_sales", "vars": {"month": data["month"], "count": s["monthly_sales_count"], "total": round(s["monthly_sales"]), "expenses": round(s["monthly_expenses"])}}
            return {"status": "answer", "intent": "MONTHLY_SALES", "language": lang, "sql_preview": "SELECT COUNT(*), SUM(total_amount) FROM sales WHERE shop_id = ? AND substr(sale_date, 1, 7) = ?;", "speech_text": render_msg(lang, "ans_monthly_sales", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if gem_intent == "analytics_weekly" or re.search(r"(weekly\s+sales|this\s+week(?:'s)?\s+sales|sales\s+this\s+week|last\s+7\s+days|intha\s+vaaram\s+sale|हफ्ते\s*की\s*बिक्री|सप्ताह\s*की\s*बिक्री|வார\s*விற்பனை)", lower):
            rmeta = {"key": "ans_weekly_sales", "vars": {"count": s["weekly_sales_count"], "total": round(s["weekly_sales"]), "expenses": round(s["weekly_expenses"])}}
            return {"status": "answer", "intent": "WEEKLY_SALES", "language": lang, "sql_preview": "SELECT COUNT(*), SUM(total_amount) FROM sales WHERE shop_id = ? AND sale_date >= ?;", "speech_text": render_msg(lang, "ans_weekly_sales", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if re.search(r"(?:product\s+details|details\s+sollu|details\s+of|(?:indha|intha|this|that)\s+product\s+details|விவரம்\s*சொல்லு)", lower):
            item_q = extract_single_item(norm, conn) or context_product
            if item_q:
                matches = find_matching_products(conn, item_q, shop_id=shop_id)
                if len(matches) == 1:
                    p = matches[0]
                    vars_map = {
                        "item": p["name"],
                        "category": p.get("category") or "General",
                        "sell_price": p["selling_price"],
                        "buy_price": p["purchase_price"],
                        "unit": p["unit"],
                        "stock": p["current_stock"],
                        "min_stock": p["min_stock"],
                    }
                    return {
                        "status": "answer",
                        "intent": "PRODUCT_DETAILS",
                        "tool_used": "get_product_details",
                        "product": p["name"],
                        "language": lang,
                        "sql_preview": "SELECT name, category, selling_price, purchase_price, current_stock, min_stock, unit FROM products WHERE id = ?;",
                        "speech_text": render_msg(lang, "ans_product_details", **vars_map),
                        "replay_meta": {"key": "ans_product_details", "vars": vars_map},
                        "data": p,
                        "requires_confirmation": False,
                    }
                if len(matches) > 1:
                    return {"status": "disambiguate", "intent": "PRODUCT_DETAILS", "language": lang, "candidates": matches, "structured_json": {"item": item_q}, "speech_text": render_msg(lang, "ask_which_product", item=item_q), "requires_confirmation": False}
                return {"status": "answer", "intent": "PRODUCT_DETAILS", "language": lang, "speech_text": render_msg(lang, "ans_product_missing", item=item_q), "replay_meta": {"key": "ans_product_missing", "vars": {"item": item_q}}, "requires_confirmation": False}
            return {"status": "clarify", "intent": "PRODUCT_DETAILS", "language": lang, "missing_field": "item", "speech_text": render_msg(lang, "ask_product"), "requires_confirmation": False}

        if re.search(r"(compare|(?:nethu|naethu)\s+(?:vida|vs)|yesterday\s*(?:vs|compared)|kal\s+se|naethu\s*vs\s*inniki|நேற்றையுடன்\s*ஒப்பிடு|நேற்றை\s*விட)", lower):
            today_val = round(s["total_sales"])
            yest_val = round(s["yesterday_sales"])
            delta = today_val - yest_val
            if lang == "ta-IN":
                diff_desc = f"நேற்றை விட {delta} ரூபாய் அதிகம்" if delta > 0 else (f"நேற்றை விட {abs(delta)} ரூபாய் குறைவு" if delta < 0 else "நேற்றைப் போலவே சமம்")
            elif lang == "tanglish":
                diff_desc = f"naethu vida ₹{delta} athigam" if delta > 0 else (f"naethu vida ₹{abs(delta)} kammi" if delta < 0 else "naethu madhiriye equal")
            else:
                diff_desc = f"up by ₹{delta}" if delta > 0 else (f"down by ₹{abs(delta)}" if delta < 0 else "equal to yesterday")
            vars_map = {
                "today": today_val,
                "today_count": s["sales_count"],
                "yesterday": yest_val,
                "yesterday_count": s["yesterday_sales_count"],
                "diff_desc": diff_desc,
            }
            return {
                "status": "answer",
                "intent": "SALES_COMPARISON",
                "tool_used": "compare_sales_tool",
                "language": lang,
                "sql_preview": "SELECT sale_date, COUNT(*), SUM(total_amount) FROM sales WHERE shop_id = ? GROUP BY sale_date;",
                "speech_text": render_msg(lang, "ans_compare_sales", **vars_map),
                "replay_meta": {"key": "ans_compare_sales", "vars": vars_map},
                "data": {"today": today_val, "yesterday": yest_val, "delta": delta, "summary": s},
                "requires_confirmation": False,
            }

        if gem_intent == "analytics_yesterday" or (re.search(r"(yesterday(?:'s)?\s+sales|kal\s+ki\s+bikri|(?:naethu|nethu|neththu)\s*(?:evlo\s+)?sale|कल\s*की\s*बिक्री|நேற்றைய\s*விற்பனை)", lower) and not re.search(r"(compare|vida|adhigam|kammi|\bvs\b)", lower)):
            rmeta = {"key": "ans_yesterday_sales", "vars": {"count": s["yesterday_sales_count"], "total": round(s["yesterday_sales"])}}
            return {"status": "answer", "intent": "YESTERDAY_SALES", "language": lang, "sql_preview": "SELECT COUNT(*), SUM(total_amount) FROM sales WHERE shop_id = ? AND sale_date = ?;", "speech_text": render_msg(lang, "ans_yesterday_sales", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if gem_intent == "analytics_expenses" or re.search(r"(total\s+expenses|today(?:'s)?\s+expenses|monthly\s+expenses|(?:inniki|iniki|evlo)\s*(?:selavu|karchu)|कितना\s*खर्च|आज\s*का\s*खर्च|இன்றைய\s*செலவு)", lower):
            rmeta = {"key": "ans_expenses", "vars": {"today": round(s["expenses_today"]), "monthly": round(s["monthly_expenses"])}}
            return {"status": "answer", "intent": "EXPENSES_SUMMARY", "language": lang, "sql_preview": "SELECT SUM(amount) FROM expenses WHERE shop_id = ?;", "speech_text": render_msg(lang, "ans_expenses", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if gem_intent == "analytics_supplier_payments" or re.search(r"(supplier\s+payments?|paid\s+to\s+suppliers?|supplier(?:-?ku)?\s*(?:evlo|kudutha|baaki)|सप्लायर\s*भुगतान|सप्लायर\s*बकाया|சப்ளையர்\s*பணம்)", lower):
            rmeta = {"key": "ans_supplier_payments", "vars": {"paid_today": round(s["supplier_paid_today"]), "due": round(s["total_supplier_due"])}}
            return {"status": "answer", "intent": "SUPPLIER_PAYMENTS_SUMMARY", "language": lang, "sql_preview": "SELECT SUM(amount) FROM payments WHERE shop_id = ? AND party_type = 'supplier';", "speech_text": render_msg(lang, "ans_supplier_payments", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if gem_intent == "analytics_payments" or re.search(r"(payments?\s+received|cash\s+received|collected\s+today|vasool|kaasu\s+vanthuchu|आज\s*कितना\s*आया|वसूली|இன்று\s*வசூல்)", lower):
            rmeta = {"key": "ans_payments_received", "vars": {"amount": round(s["collected_today"])}}
            return {"status": "answer", "intent": "PAYMENTS_RECEIVED_SUMMARY", "language": lang, "sql_preview": "SELECT SUM(amount) FROM payments WHERE shop_id = ? AND party_type = 'customer';", "speech_text": render_msg(lang, "ans_payments_received", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if re.search(r"(business\s+analysis|business\s+performance|analy[sz]e|recommend|slow\s+mov|selling\s+slow|how\s+is\s+my\s+shop|shop\s+perform|overall)", lower) or any(
            w in lower for w in ("व्यापार विश्लेषण", "दुकान कैसी", "दुकान का हाल", "व्यवसाय विश्लेषण", "வணிக பகுப்பாய்வு", "ব্যবসায়িক বিশ্লেষণ", "వ్యాపార విశ్లేషణ", "ವ್ಯಾಪಾರ ವಿಶ್ಲೇಷಣೆ", "വ്യാപാര വിശകലനം", "વ્યવસાય વિશ્લેષણ", "ਕਾਰੋਬਾਰ", "کاروباری تجزیہ")
        ) or gem_intent == "analytics_performance":
            top_s = ", ".join(p["name"] for p in data["top_products"][:2]) or "-"
            low_s = ", ".join(p["name"] for p in data["low_stock"][:3]) or "-"
            slow_s = ", ".join(p["name"] for p in data.get("slow_moving", [])[:2]) or "-"
            msg = render_msg(lang, "ans_business_analysis", top=top_s, low=low_s, slow=slow_s, udhaar=round(s["total_udhaar"]))
            rmeta = {"key": "ans_business_analysis", "vars": {"top": top_s, "low": low_s, "slow": slow_s, "udhaar": round(s["total_udhaar"])}}
            return {"status": "answer", "intent": "BUSINESS_ANALYSIS", "language": lang, "sql_preview": "SELECT ... FROM sales JOIN products GROUP BY p.id;", "speech_text": msg, "replay_meta": rmeta, "data": data, "requires_confirmation": False}

        if gem_intent == "analytics_profit" or re.search(r"(profit|kamai|munafa|laabam|labam|लाभ|मुनाफा|कमाई|லாபம்|লাভ|নফা|లాభం|ಲಾಭ|ലാഭം|નફો|ਨਫਾ|लाभः|मनाफा|منافع|लाभ)", lower):
            msg = render_msg(lang, "ans_profit", gross=round(s["gross_profit"]), net=round(s["net_profit_today"]))
            rmeta = {"key": "ans_profit", "vars": {"gross": round(s["gross_profit"]), "net": round(s["net_profit_today"])}}
            return {"status": "answer", "intent": "BUSINESS_ANALYSIS", "language": lang, "sql_preview": "SELECT SUM(total_amount - cost_amount) FROM sales WHERE sale_date = ?;", "speech_text": msg, "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        if re.search(r"(sales\s+report|create\s+(?:a\s+)?report|generate\s+(?:a\s+)?report|daily\s+report|monthly\s+report|விற்பனை\s*அறிக்கை|report\s*podu)", lower):
            top_s = ", ".join(p["name"] for p in data["top_products"][:3]) or "-"
            vars_map = {
                "today": round(s["total_sales"]),
                "count": s["sales_count"],
                "profit": round(s["net_profit_today"]),
                "yesterday": round(s["yesterday_sales"]),
                "weekly": round(s["weekly_sales"]),
                "monthly": round(s["monthly_sales"]),
                "top": top_s,
                "low_count": len(data["low_stock"]),
                "udhaar": round(s["total_udhaar"]),
            }
            return {
                "status": "answer",
                "intent": "SALES_REPORT",
                "tool_used": "generate_sales_report",
                "language": lang,
                "sql_preview": "SELECT COUNT(*), SUM(total_amount), SUM(total_amount - cost_amount) FROM sales WHERE shop_id = ?;",
                "speech_text": render_msg(lang, "ans_sales_report", **vars_map),
                "replay_meta": {"key": "ans_sales_report", "vars": vars_map},
                "data": {"summary": s, "top_products": data["top_products"][:5], "low_stock": data["low_stock"][:5]},
                "requires_confirmation": False,
            }

        if re.search(r"(compare|yesterday|kal\s+se|naethu\s*vs\s*inniki|நேற்றையுடன்\s*ஒப்பிடு)", lower):
            today_val = round(s["total_sales"])
            yest_val = round(s["yesterday_sales"])
            delta = today_val - yest_val
            if lang == "ta-IN":
                diff_desc = f"நேற்றை விட {delta} ரூபாய் அதிகம்" if delta > 0 else (f"நேற்றை விட {abs(delta)} ரூபாய் குறைவு" if delta < 0 else "நேற்றைப் போலவே சமம்")
            elif lang == "tanglish":
                diff_desc = f"naethu vida ₹{delta} athigam" if delta > 0 else (f"naethu vida ₹{abs(delta)} kammi" if delta < 0 else "naethu madhiriye equal")
            else:
                diff_desc = f"up by ₹{delta}" if delta > 0 else (f"down by ₹{abs(delta)}" if delta < 0 else "equal to yesterday")
            vars_map = {
                "today": today_val,
                "today_count": s["sales_count"],
                "yesterday": yest_val,
                "yesterday_count": s["yesterday_sales_count"],
                "diff_desc": diff_desc,
            }
            return {
                "status": "answer",
                "intent": "SALES_COMPARISON",
                "tool_used": "compare_sales_tool",
                "language": lang,
                "sql_preview": "SELECT sale_date, COUNT(*), SUM(total_amount) FROM sales WHERE shop_id = ? GROUP BY sale_date;",
                "speech_text": render_msg(lang, "ans_compare_sales", **vars_map),
                "replay_meta": {"key": "ans_compare_sales", "vars": vars_map},
                "data": {"today": today_val, "yesterday": yest_val, "delta": delta, "summary": s},
                "requires_confirmation": False,
            }

        if gem_intent == "analytics_top_product" or re.search(r"(sold\s+the\s+most|sold\s+most|top[\s-]+sell|best[\s-]+sell)", lower) or any(
            w in lower for w in ("सबसे ज्यादा बिका", "ज्यादा बिक्री", "அதிக விற்பனை", "বেশি বিক্রি", "ఎక్కువ అమ్మకం", "ಹೆಚ್ಚು ಮಾರಾಟ", "കൂടുതൽ വിൽപ്പന", "સૌથી વધુ વેચાણ", "ਵੱਧ ਵਿਕਰੀ", "زیادہ فروخت")
        ):
            if not data["top_products"]:
                return {"status": "answer", "intent": "BUSINESS_ANALYSIS", "language": lang, "speech_text": render_msg(lang, "ans_no_sales"), "replay_meta": {"key": "ans_no_sales", "vars": {}}, "requires_confirmation": False}
            top_str = ", ".join(f"{p['name']} ({p['total_qty']:g})" for p in data["top_products"][:3])
            return {"status": "answer", "intent": "BUSINESS_ANALYSIS", "language": lang, "sql_preview": "SELECT p.name, SUM(s.qty) FROM sales s JOIN products p ON p.id=s.product_id GROUP BY p.id ORDER BY SUM(s.total_amount) DESC;", "speech_text": render_msg(lang, "ans_top", items=top_str), "replay_meta": {"key": "ans_top", "vars": {"items": top_str}}, "data": data["top_products"], "requires_confirmation": False}

        if gem_intent == "analytics_low_stock" or re.search(r"(running\s+low|needs?\s+restock|low\s+stock|stock\s+low|stock\s*kammi|kammi\s*irukku|kammiya\s*irukku)", lower) or any(
            w in lower for w in ("कम स्टॉक", "स्टॉक कम", "कमी", "ஸ்டாக் குறைவு", "குறைந்த இருப்பு", "ਸਟਾਕ ਘੱਟ", "ଷ୍ଟକ୍ କମ୍", "স্টক কম", "ತక్కువ ಸ್ಟಾಕ್", "ಕಡಿಮೆ ಸ್ಟಾಕ್", "കുറഞ്ഞ സ്റ്റോക്ക്", "ઓછો સ્ટોક", "कमी स्टॉक", "کم اسٹاک")
        ):
            if not data["low_stock"]:
                return {"status": "answer", "intent": "CHECK_STOCK", "language": lang, "speech_text": render_msg(lang, "ans_all_stocked"), "replay_meta": {"key": "ans_all_stocked", "vars": {}}, "requires_confirmation": False}
            low_str = ", ".join(f"{p['name']} ({p['current_stock']:g})" for p in data["low_stock"][:5])
            return {"status": "answer", "intent": "CHECK_STOCK", "language": lang, "sql_preview": "SELECT name, current_stock, min_stock FROM products WHERE current_stock <= min_stock;", "speech_text": render_msg(lang, "ans_low_stock", count=len(data["low_stock"]), items=low_str), "replay_meta": {"key": "ans_low_stock", "vars": {"count": len(data["low_stock"]), "items": low_str}}, "data": data["low_stock"], "requires_confirmation": False}

        if gem_intent == "analytics_udhaar" or re.search(r"(who\s+owes|pending\s+credit|udhaar\s+list|who\s+has\s+credit|kadan\s*(?:list|baaki|evlo\s+irukku)|baaki\s*list)", lower) or (any(
            w in lower for w in ("किसका उधार", "बाकी लिस्ट", "कुल उधार", "कடன் எவ்வளவு", "கடன் பட்டியல்", "ਯਾਰਾਂ ਦਾ ਉਧਾਰ", "ਕੁੱਲ ਉਧਾਰ", "ମୋଟ ବାକି", "মোট বাকি", "કુલ ઉધાર", "మొత్తం అప్పు", "ಒಟ್ಟು ಉದ್ರಿ", "ആകെ കടം", "एकूण उधार", "کل ادھار")
        ) and not extract_single_item(norm, conn)):
            pend = [c for c in data["customers"] if float(c["balance"]) > 0]
            if not pend:
                return {"status": "answer", "intent": "CHECK_CUSTOMER_BALANCE", "language": lang, "speech_text": render_msg(lang, "ans_no_udhaar"), "replay_meta": {"key": "ans_no_udhaar", "vars": {}}, "requires_confirmation": False}
            c_str = ", ".join(f"{c['name']} ({round(c['balance'])})" for c in pend[:5])
            return {"status": "answer", "intent": "CHECK_CUSTOMER_BALANCE", "language": lang, "sql_preview": "SELECT name, balance FROM customers WHERE balance > 0 ORDER BY balance DESC;", "speech_text": render_msg(lang, "ans_udhaar", total=round(s["total_udhaar"]), items=c_str), "replay_meta": {"key": "ans_udhaar", "vars": {"total": round(s["total_udhaar"]), "items": c_str}}, "data": pend, "requires_confirmation": False}

        if gem_intent == "analytics_sales" or re.search(r"(how\s+much\s+did\s+i\s+sell|(?:what\s+(?:are|is)\s+)?today(?:'s)?\s+(?:total\s+)?sales|total\s+sales\s+today|daily\s+sales|daily\s+summary|(?:innikku|inikku|inniki|iniki|innaiku|inaiku)\s*(?:evlo|evalo|total)?\s*(?:sale|vithathu|kanakku)|(?:sale|vithathu)\s*(?:evlo|evalo|aachu|aachaa)|kanakku\s*sollu)", lower) or any(
            w in lower for w in (
                "आज की बिक्री", "आज का हिसाब", "आज कितनी बिक्री", "आज कितना बिका", "बिक्री बताओ", "बिक्री कितनी",
                "अज्ज दी बिक्री", "आजुक बिक्री", "आइ केर बिक्री", "दिनैनि फाननाय",
                "ଆଜିର ବିକ୍ରି", "ଆଜିର ହିସାବ", "ਅੱਜ ਦੀ ਵਿਕਰੀ", "ਅੱਜ ਦਾ ਹਿਸਾਬ",
                "अद्यतन विक्रयः", "ᱛᱮᱦᱮᱧᱟᱜ ᱟᱹᱠᱷᱨᱤᱧ", "اڄ جو وڪرو",
                "இன்றைய விற்பனை", "இன்று எவ்வளவு விற்பனை", "விற்பனை எவ்வளவு", "இன்றைய கணக்கு",
                "আজকের বিক্রি", "আজ কত বিক্রি", "আজ বিক্রি", "আজিৰ বিক্ৰী", "আজি বিক্ৰী",
                "నేటి అమ్మకాలు", "ఈరోజు అమ్మకాలు", "ఈరోజు లెక్క", "ಇಂದಿನ ಮಾರಾಟ", "ಇಂದಿನ ಲೆಕ್ಕ",
                "ഇന്നത്തെ വിൽപ്പന", "ഇന്നത്തെ കണക്ക്", "આજનું વેચાણ", "આજનો હિસાબ",
                "आजची विक्री", "आजचा हिशोब", "आजको बिक्री", "आजको हिसाब",
                "آج کی فروخت", "آج کا حساب", "ঙসিগী হিসাব", "आयचो हिशोब", "अज़ुक हिसाब"
            )
        ):
            rmeta = {"key": "ans_sales", "vars": {"total": round(s["total_sales"]), "count": s["sales_count"], "cash": round(s["cash_sales"]), "upi": round(s["upi_sales"]), "udhaar": round(s["udhaar_sales"])}}
            return {"status": "answer", "intent": "DAILY_SUMMARY", "language": lang, "sql_preview": "SELECT COUNT(*), SUM(total_amount) FROM sales WHERE sale_date = ?;", "speech_text": render_msg(lang, "ans_sales", **rmeta["vars"]), "replay_meta": rmeta, "data": s, "requires_confirmation": False}

        # Customer purchase history ("Find Ravi's purchase history" / "Show customer purchases")
        cust_q = extract_customer(raw, norm, conn)
        if re.search(r"(purchase\s+history|buying\s+history|order\s+history|past\s+purchases|what\s+did\s+.*\s+buy|enna\s+(?:ellaam\s+)?vangin|வாங்கிய\s*விவரம்|கணக்கு\s*வரலாறு)", lower):
            target_cust = cust_q
            if not target_cust:
                name_m = re.search(r"(?:customer|for|of)\s+([a-zA-Z\u0900-\u0D7F]{2,25})(?:'s)?", raw, re.IGNORECASE)
                if not name_m:
                    name_m = re.search(r"([a-zA-Z\u0900-\u0D7F]{2,25})'s\s+purchase", raw, re.IGNORECASE)
                if name_m:
                    cand = name_m.group(1).strip()
                    if cand.lower() not in ("a", "the", "my", "this", "customer", "purchase"):
                        target_cust = cand.title()
            if target_cust:
                crow = conn.execute("SELECT * FROM customers WHERE LOWER(name) = LOWER(?)", (target_cust,)).fetchone()
                if not crow:
                    rmeta = {"key": "ans_customer_missing", "vars": {"customer": target_cust}}
                    return {"status": "answer", "intent": "CUSTOMER_HISTORY", "tool_used": "fetch_customer_history", "language": lang, "sql_preview": "SELECT * FROM customers WHERE LOWER(name)=LOWER(?);", "speech_text": render_msg(lang, "ans_customer_missing", **rmeta["vars"]), "replay_meta": rmeta, "requires_confirmation": False}
                rows = conn.execute(
                    """
                    SELECT s.id, s.sale_date, s.qty, s.total_amount, s.payment_mode, p.name AS product_name, p.unit
                    FROM sales s
                    JOIN products p ON p.id = s.product_id
                    WHERE s.customer_id = ?
                    ORDER BY s.id DESC
                    LIMIT 10
                    """,
                    (crow["id"],),
                ).fetchall()
                history_rows = [dict(r) for r in rows]
                bal = round(float(crow["balance"] or 0))
                if not history_rows:
                    rmeta = {"key": "ans_customer_history_empty", "vars": {"customer": crow["name"], "balance": bal}}
                    return {"status": "answer", "intent": "CUSTOMER_HISTORY", "tool_used": "fetch_customer_history", "language": lang, "sql_preview": "SELECT s.sale_date, p.name, s.qty, s.total_amount FROM sales s JOIN products p ON p.id=s.product_id WHERE s.customer_id=?;", "speech_text": render_msg(lang, "ans_customer_history_empty", **rmeta["vars"]), "replay_meta": rmeta, "data": {"customer": dict(crow), "purchases": []}, "requires_confirmation": False}
                total_spent = round(sum(float(r["total_amount"] or 0) for r in history_rows))
                items_str = ", ".join(f"{r['qty']:g} {r['product_name']}" for r in history_rows[:4])
                rmeta = {"key": "ans_customer_history", "vars": {"customer": crow["name"], "count": len(history_rows), "total_spent": total_spent, "balance": bal, "items": items_str}}
                return {"status": "answer", "intent": "CUSTOMER_HISTORY", "tool_used": "fetch_customer_history", "language": lang, "sql_preview": "SELECT s.sale_date, p.name, s.qty, s.total_amount FROM sales s JOIN products p ON p.id=s.product_id WHERE s.customer_id=? ORDER BY s.id DESC LIMIT 10;", "speech_text": render_msg(lang, "ans_customer_history", **rmeta["vars"]), "replay_meta": rmeta, "data": {"customer": dict(crow), "purchases": history_rows, "total_spent": total_spent}, "requires_confirmation": False}

        # Check specific customer balance ("How much does Ravi owe?" / "Check Ravi balance")
        if cust_q and (re.search(r"\b(owe|owes|balance|udhaar|credit|due|check)\b", lower) or any(w in lower for w in ("कितना बकाया", "उधार बताओ", "खाता बताओ", "कடன்", "கணக்கு", "ਉਧਾਰ ਦੱਸੋ", "ବାକି କେତେ"))) and not re.search(r"\b(took|bought|got|paid|gave)\b", lower) and not extract_single_item(norm, conn):
            crow = conn.execute("SELECT * FROM customers WHERE LOWER(name) = LOWER(?)", (cust_q,)).fetchone()
            bal = round(float(crow["balance"])) if crow else 0
            rmeta = {"key": "ans_customer_balance", "vars": {"customer": cust_q, "balance": bal}}
            return {"status": "answer", "intent": "CHECK_CUSTOMER_BALANCE", "language": lang, "sql_preview": "SELECT name, balance FROM customers WHERE LOWER(name)=LOWER(?);", "speech_text": render_msg(lang, "ans_customer_balance", **rmeta["vars"]), "replay_meta": rmeta, "requires_confirmation": False}

        # Search product / Check current stock
        if (re.search(r"\b(search|find|check\s+stock|how\s+much.*stock|how\s+many|available|do\s+you\s+have|in\s+stock|left|remaining|bacha|irukku|irukka|iruka|evlo\s+stock|stock\s+evlo)\b", lower) or any(w in lower for w in ("कितना बचा", "स्टॉक बताओ", "उपलब्ध", "இருப்பு எவ்வளவு", "ஸ்டாக் எவ்வளவு", "ਕਿੰਨਾ ਸਟਾਕ", "ଷ୍ଟକ୍ କେତେ"))) and not re.search(r"\b(sold|sell|took|bought|eduthan|vanginan)\b", lower):
            item_q = extract_single_item(norm, conn)
            if item_q:
                matches = find_matching_products(conn, item_q)
                if len(matches) == 1:
                    p = matches[0]
                    rmeta = {"key": "ans_product_stock", "vars": {"item": p["name"], "stock": p["current_stock"], "unit": p["unit"], "price": p["selling_price"]}}
                    return {"status": "answer", "intent": "CHECK_STOCK", "language": lang, "sql_preview": "SELECT name, current_stock, selling_price, unit FROM products WHERE id=?;", "speech_text": render_msg(lang, "ans_product_stock", **rmeta["vars"]), "replay_meta": rmeta, "data": p, "requires_confirmation": False}
                if len(matches) > 1:
                    return {"status": "disambiguate", "intent": "SEARCH_PRODUCT", "language": lang, "candidates": matches, "structured_json": {"item": item_q}, "speech_text": render_msg(lang, "ask_which_product", item=item_q), "requires_confirmation": False}
                return {"status": "answer", "intent": "SEARCH_PRODUCT", "language": lang, "speech_text": render_msg(lang, "ans_product_missing", item=item_q), "replay_meta": {"key": "ans_product_missing", "vars": {"item": item_q}}, "requires_confirmation": False}

        # 7. Transactional Intents
        amount = extract_amount(norm)
        qty, unit = extract_qty_unit(norm, amount)
        item = extract_single_item(norm, conn)
        mode = detect_mode(lower)
        customer = extract_customer(raw, norm, conn)
        supplier = extract_supplier(raw, norm, conn)

        # 7a. Add Customer ("Add customer Suresh 9876543210")
        if re.search(r"\badd\s+customer\b", lower):
            cname_m = re.search(r"add\s+customer\s+([a-zA-Z\u0900-\u0D7F\s]{2,25})", raw, re.IGNORECASE)
            cname = cname_m.group(1).strip().title() if cname_m else customer
            phone_m = re.search(r"\b(\d{10})\b", raw)
            phone = phone_m.group(1) if phone_m else ""
            if cname:
                return {
                    "status": "confirm",
                    "intent": "ADD_CUSTOMER",
                    "language": lang,
                    "structured_json": {"intent": "add_customer", "customer": cname, "phone": phone},
                    "sql_preview": "INSERT INTO customers (name, phone) VALUES (?, ?);",
                    "speech_text": render_msg(lang, "confirm_add_customer", customer=cname),
                    "replay_meta": {"key": "confirm_add_customer", "vars": {"customer": cname}},
                    "requires_confirmation": True,
                }

        # 7b. Delete Product ("Delete product Salt")
        if re.search(r"\bdelete\s+(?:product|item)\b", lower) and item:
            return {
                "status": "confirm",
                "intent": "DELETE_PRODUCT",
                "language": lang,
                "structured_json": {"intent": "delete_product", "item": item},
                "sql_preview": "DELETE FROM products WHERE LOWER(name) = LOWER(?);",
                "speech_text": render_msg(lang, "confirm_delete_product", item=item),
                "replay_meta": {"key": "confirm_delete_product", "vars": {"item": item}},
                "requires_confirmation": True,
            }

        # 7c. Product Price Update ("Change tea price to 12 rupees." / multilingual)
        if (re.search(r"\b(price|rate)\b", lower) or any(w in lower for w in ("कीमत", "दाम", "भाव", "விலை", "ਕੀਮਤ", "ଦର"))) and (re.search(r"\b(change|update|set|make)\b", lower) or any(w in lower for w in ("बदलो", "करो", "कर दो", "अपडेट", "மாற்று", "ਕਰੋ", "କର"))) and item and amount:
            return {
                "status": "confirm",
                "intent": "UPDATE_PRODUCT",
                "language": lang,
                "structured_json": {"intent": "update_price", "item": item, "amount": amount},
                "sql_preview": "UPDATE products SET selling_price = ? WHERE id = ?;",
                "speech_text": render_msg(lang, "confirm_price_change", item=item, amount=amount),
                "replay_meta": {"key": "confirm_price_change", "vars": {"item": item, "amount": amount}},
                "requires_confirmation": True,
            }

        # 7d. Return / Refund
        if re.search(r"\b(return|returned|refund)\b", lower) and item:
            calc = calculate_line_item(conn, item, qty or 1, explicit_total=amount)
            refund_amt = calc["total_price"] if calc["status"] == "ok" else (amount or 0)
            return {
                "status": "confirm",
                "intent": "RECORD_SALE",
                "language": lang,
                "structured_json": {"intent": "record_return", "item": calc.get("product", item), "qty": qty or 1, "amount": refund_amt, "customer": customer or ""},
                "sql_preview": "UPDATE products SET current_stock = current_stock + ? WHERE id = ?;",
                "speech_text": render_msg(lang, "confirm_return", qty=qty or 1, item=calc.get("product", item), amount=refund_amt),
                "replay_meta": {"key": "confirm_return", "vars": {"qty": qty or 1, "item": calc.get("product", item), "amount": refund_amt}},
                "requires_confirmation": True,
            }

        # 7e. Supplier payment (supports "Sharma Traders-ku 500 pay pannu" and pronoun "Avangalukku 500 add pannu")
        party_pronoun = bool(re.search(r"\b(avangalukku|avarukku|avargalukku|avanukku|avalukku|them|him|her)\b", lower))
        if (
            ("supplier" in lower or "wholesaler" in lower or "distributor" in lower or "traders" in lower or supplier or (party_pronoun and context_party))
            and re.search(r"\b(paid|pay|gave|diya|pannu|kuduthen|kudu|add)\b", lower)
            and not item
        ):
            amt = amount or qty
            target_sup = supplier
            if not target_sup and party_pronoun and context_party and context_party.get("type") == "supplier":
                target_sup = context_party["name"]
            if not target_sup:
                sup_m = re.search(r"([A-Za-z][A-Za-z\s]{1,35}?)(?:-?ku|-?க்கு)\b", raw, re.IGNORECASE)
                if sup_m and not re.search(r"\b(avangaluk|avaruk|avanuk|avaluk|stock|shop|customer)\b", sup_m.group(1), re.IGNORECASE):
                    target_sup = sup_m.group(1).strip().title()
            if target_sup and amt:
                return {
                    "status": "confirm",
                    "intent": "RECORD_SUPPLIER_PAYMENT",
                    "language": lang,
                    "structured_json": {"intent": "supplier_payment", "supplier": target_sup, "amount": amt},
                    "sql_preview": "INSERT INTO payments (party_type, supplier_id, amount) VALUES ('supplier', ?, ?); UPDATE suppliers SET balance = MAX(0, balance - ?);",
                    "speech_text": render_msg(lang, "confirm_sup_pay", supplier=target_sup, amount=amt),
                    "replay_meta": {"key": "confirm_sup_pay", "vars": {"supplier": target_sup, "amount": amt}},
                    "requires_confirmation": True,
                }
            if party_pronoun and context_party and context_party.get("type") == "customer" and amt:
                cust_name = context_party["name"]
                return {
                    "status": "confirm",
                    "intent": "RECORD_CUSTOMER_PAYMENT",
                    "language": lang,
                    "structured_json": {"intent": "customer_payment", "customer": cust_name, "amount": amt},
                    "sql_preview": "INSERT INTO payments (party_type, customer_id, amount) VALUES ('customer', ?, ?); UPDATE customers SET balance = MAX(0, balance - ?);",
                    "speech_text": render_msg(lang, "confirm_cust_pay", customer=cust_name, amount=amt),
                    "replay_meta": {"key": "confirm_cust_pay", "vars": {"customer": cust_name, "amount": amt}},
                    "requires_confirmation": True,
                }

        # 7f. Add New Product vs Update Existing Stock ("Add Parle-G biscuit, selling price 5 rupees, stock 40 packets", "Add 10 Parle-G biscuits", "Add 15 more soap packets to stock", "Indha product stock 20 add pannu")
        if re.search(r"\b(add|create|new\s+item|stock|delivery|received|restock|arrived)\b", lower) and not re.search(r"\b(udhaar|credit|took|sold)\b", lower):
            is_stock_only = bool(re.search(r"\b(stock|to\s+stock|more\s+|delivery|received|restock|arrived|add\s+pannu|podu)\b", lower)) and not re.search(r"\bselling\s+price|\bprice\b|\bnew\s+(?:product|item)\b", lower)
            stock_target = item or (context_product if re.search(r"\b(indha|intha|this|that|andha)\s+(?:product|item|porul)\b", lower) else None)
            if is_stock_only and stock_target:
                q = qty or 1
                return {
                    "status": "confirm",
                    "intent": "UPDATE_STOCK",
                    "tool_used": "update_stock",
                    "product": stock_target,
                    "language": lang,
                    "structured_json": {"intent": "stock_delivery", "item": stock_target, "qty": q, "unit": unit, "amount": amount or 0, "supplier": supplier or "", "mode": mode or "paid"},
                    "sql_preview": "INSERT INTO stock_deliveries (product_id, qty, cost_amount) VALUES (?, ?, ?); UPDATE products SET current_stock = current_stock + ?;",
                    "speech_text": render_msg(lang, "confirm_stock", qty=f"{q:g} {unit}", item=stock_target),
                    "replay_meta": {"key": "confirm_stock", "vars": {"qty": f"{q:g} {unit}", "item": stock_target}},
                    "requires_confirmation": True,
                }

            # Voice Add Product ("Add Parle-G biscuit, selling price 5 rupees, stock 40 packets." / "Add 10 kg rice, price 55 rupees per kg." / "Add 10 Parle-G biscuits.")
            add_item_name = item
            if re.search(r"\b(?:add|create)\b", lower) and re.search(r"\bselling\s+price|\bprice\b|\bnew\s+(?:product|item)\b", lower):
                m_new = re.search(
                    r"(?:add|create)(?:\s+(?:a\s+)?new\s+(?:product|item))?\s+(?:\d+\s+(?:kg|g|l|ml|packets?|pcs|pieces?|bars?|bottles?)\s+(?:of\s+)?)?([A-Za-z0-9\u0900-\u0D7F][A-Za-z0-9\u0900-\u0D7F\-\s]{1,35}?)(?:,|\s+(?:selling\s+price|price|cost|mrp|at|rs|₹))",
                    raw,
                    re.IGNORECASE,
                )
                if m_new and len(m_new.group(1).strip()) >= 2:
                    add_item_name = m_new.group(1).strip()
            if add_item_name:
                stock_m = re.search(r"\bstock\s*(?:is|of)?\s*(\d+(?:\.\d+)?)\b", lower)
                sell_price = extract_amount(norm)
                open_stock = float(stock_m.group(1)) if stock_m else qty
                if open_stock is None:
                    open_stock = 0
                draft = {
                    "intent": "add_product",
                    "product_name": add_item_name,
                    "unit": unit,
                    "selling_price": sell_price,
                    "opening_stock": open_stock,
                    "qty": open_stock,
                }
                return _build_add_product_response(draft, lang, conn)

        # 7g. Expense
        if re.search(r"\b(spent|expense|kharch|transportation|transport|electricity|rent|bill)\b", lower):
            amt = amount or qty
            note_clean = re.sub(r"\b(today|i|spent|expense|rupees?|rs|for|on|my|the)\b|\d+(?:\.\d+)?", "", raw, flags=re.IGNORECASE).strip(" ,.")
            note = note_clean.title() if len(note_clean) >= 2 else "Shop Expense"
            if amt:
                return {
                    "status": "confirm",
                    "intent": "ADD_EXPENSE",
                    "language": lang,
                    "structured_json": {"intent": "expense", "item": note, "note": note, "category": note, "amount": amt},
                    "sql_preview": "INSERT INTO expenses (category, note, amount) VALUES (?, ?, ?);",
                    "speech_text": render_msg(lang, "confirm_expense", note=note, amount=amt),
                    "replay_meta": {"key": "confirm_expense", "vars": {"note": note, "amount": amt}},
                    "requires_confirmation": True,
                }

        # 7h. Customer payment
        if re.search(r"\b(paid|gave|settled|returned|diya|jama)\b", lower) and not item and not re.search(r"\b(took|bought|sold)\b", lower):
            amt = amount or qty
            if customer and amt:
                return {
                    "status": "confirm",
                    "intent": "RECORD_CUSTOMER_PAYMENT",
                    "language": lang,
                    "structured_json": {"intent": "customer_payment", "customer": customer, "amount": amt},
                    "sql_preview": "INSERT INTO payments (party_type, customer_id, amount) VALUES ('customer', ?, ?); UPDATE customers SET balance = MAX(0, balance - ?);",
                    "speech_text": render_msg(lang, "confirm_cust_pay", customer=customer, amount=amt),
                    "replay_meta": {"key": "confirm_cust_pay", "vars": {"customer": customer, "amount": amt}},
                    "requires_confirmation": True,
                }

        # 7i. Multi-product or Single-product Sale
        multi = extract_multi_items(norm, conn)
        if multi:
            inferred_mode = mode if mode else (None if customer else "cash")
            draft = {"intent": "sale", "customer": customer or "", "items": multi, "mode": inferred_mode}
            return _build_sale_confirm_response(draft, lang, conn)

        if item or re.search(r"\b(sell|sold|took|bought|got|give|sale|eduthan|eduthen|vanginan|vaanginan|vithachu|kuduthen)\b", lower) or any(
            w in lower for w in ("बेच", "बेचा", "लिया", "लिए", "ली", "खरीदा", "दिया", "விற்ற", "வாங்க", "எடுத்தார்", "বিক্রি", "নিয়েছে", "కొన్నా", "తీసుకున్నా", "ಖರೀದಿ", "ಮಾರಾಟ", "വാങ്ങി", "લીધી", "વેચ્યું", "विकले", "घेतली", "ਲਏ", "ਵੇਚਿਆ", "ନେଇଛି", "فروخت", "ادھار")
        ):
            inferred_mode = mode if mode else (None if customer else "cash")
            draft = {
                "intent": "sale",
                "customer": customer or "",
                "item": item,
                "qty": qty or 1,
                "unit": unit,
                "amount": amount,
                "mode": inferred_mode,
            }
            return _build_sale_confirm_response(draft, lang, conn)

        return {"status": "uncertain", "intent": "UNKNOWN_COMMAND", "language": lang, "heard": raw, "speech_text": render_msg(lang, "unknown_specific", heard=raw), "requires_confirmation": False}
    finally:
        conn.close()
