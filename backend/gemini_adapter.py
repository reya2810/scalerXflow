"""
Official Google Gemini API Adapter for Dukaan Dost.
Uses GEMINI_API_KEY from backend environment variables (never exposed to frontend).
Produces strict structured JSON output; never generates or executes raw SQL.
Gracefully returns None when GEMINI_API_KEY is not configured so local NLU handles it.
"""
from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Optional

import httpx

from .i18n import get_pack

_ROOT_DIR = os.path.dirname(os.path.dirname(__file__))
_ENV_LOADED = False


def _load_backend_env() -> None:
    """Load key=value pairs from workspace .env into process env without overwriting explicit env vars."""
    global _ENV_LOADED
    if _ENV_LOADED:
        return
    _ENV_LOADED = True
    env_path = os.path.join(_ROOT_DIR, ".env")
    if not os.path.exists(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
    except OSError:
        pass


_load_backend_env()
GEMINI_MODEL = os.environ.get("DUKAAN_GEMINI_MODEL", "gemini-3.5-flash-lite")
GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


def _get_api_key() -> str:
    _load_backend_env()
    return os.environ.get("GEMINI_API_KEY", "").strip()


def is_gemini_configured() -> bool:
    return bool(_get_api_key())


def call_gemini_structured(
    user_text: str,
    lang_code: str,
    products: List[Dict[str, Any]],
    customers: List[Dict[str, Any]],
    pending: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    api_key = _get_api_key()
    if not api_key:
        return None

    pack = get_pack(lang_code)
    product_catalog = ", ".join(f"{p['name']} (₹{p['selling_price']}/{p['unit']})" for p in products[:25])
    customer_names = ", ".join(c["name"] for c in customers[:25])

    if lang_code == "tanglish":
        lang_rules = (
            "You are a multilingual conversational assistant. Understand Tamil, English and Tanglish (Tamil spoken conversationally but written using English letters).\n"
            "When the user speaks Tanglish:\n"
            "- Understand the intended Tamil meaning, even when spelling is informal.\n"
            "- Interpret Tamil-English mixed sentences correctly.\n"
            "- Do not treat Tanglish as random English text.\n"
            "- Do not invent missing context.\n"
            "- If the meaning is genuinely unclear, ask the user to clarify in simple Tanglish.\n"
            "- Reply in the language and style the user prefers.\n"
            "- If the user speaks Tanglish, respond naturally in Tanglish unless they request Tamil or English.\n"
            "- Preserve names, numbers, technical terms and important details.\n"
            "- Never change the user's question into a different question.\n"
            f"TARGET LANGUAGE CODE: tanglish\n"
        )
    else:
        lang_rules = (
            "You are a multilingual conversational assistant. Understand Tamil, English and Tanglish (Tamil spoken conversationally but written using English letters).\n"
            f"TARGET LANGUAGE: {pack['name']} ({lang_code}) in native script ({pack['native']}).\n"
            "2. All natural language in response_text MUST match the target language and native script without Hinglish or mixing unless Tanglish/English is selected.\n"
            "Preserve names, numbers, technical terms and important details. Never change the user's question into a different question.\n"
        )

    system_instruction = (
        f"{lang_rules}"
        "STRICT JSON RULES:\n"
        "1. Output ONLY valid JSON matching the requested schema.\n"
        "3. Never output SQL statements. Never invent product prices, stock counts, or financial totals.\n"
        "4. Always set language equal to the requested TARGET LANGUAGE code.\n"
        "5. Valid intents: record_sale, add_stock, update_stock, customer_payment, supplier_payment, "
        "record_expense, update_price, record_return, analytics_sales, analytics_yesterday, analytics_weekly, "
        "analytics_monthly, analytics_expenses, analytics_payments, analytics_supplier_payments, analytics_profit, "
        "analytics_top_product, analytics_low_stock, analytics_udhaar, analytics_performance, "
        "inventory_count, inventory_price, inventory_out_of_stock, inventory_all, inventory_recent, inventory_value, "
        "confirm, cancel, edit_pending, unknown.\n"
        f"Shop products: {product_catalog}\n"
        f"Known customers: {customer_names}\n"
        f"Pending context: {json.dumps(pending or {}, ensure_ascii=False)}"
    )

    body = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": user_text}]}],
        "generationConfig": {
            "temperature": 0.2,
            "response_mime_type": "application/json",
            "response_schema": {
                "type": "OBJECT",
                "properties": {
                    "language": {"type": "STRING"},
                    "intent": {"type": "STRING"},
                    "customer": {"type": "STRING"},
                    "supplier": {"type": "STRING"},
                    "product": {"type": "STRING"},
                    "quantity": {"type": "NUMBER"},
                    "unit_price": {"type": "NUMBER"},
                    "total_price": {"type": "NUMBER"},
                    "payment_type": {"type": "STRING"},
                    "items": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "product": {"type": "STRING"},
                                "quantity": {"type": "NUMBER"},
                                "unit_price": {"type": "NUMBER"},
                                "total_price": {"type": "NUMBER"}
                            }
                        }
                    },
                    "note": {"type": "STRING"},
                    "needs_confirmation": {"type": "BOOLEAN"},
                    "response_text": {"type": "STRING"}
                },
                "required": ["language", "intent", "needs_confirmation", "response_text"]
            },
        },
    }

    url = GEMINI_ENDPOINT.format(model=GEMINI_MODEL)
    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(url, params={"key": api_key}, json=body)
            if resp.status_code != 200:
                return None
            data = resp.json()
            text_out = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text_out)
            parsed["_provider"] = "gemini_api"
            # Reject or tag if Gemini tried to switch away from locked target language
            if parsed.get("language") and parsed["language"] != lang_code:
                parsed["language_mismatch_corrected"] = True
                parsed["language"] = lang_code
            # Strip English prose in response_text when target is a native regional script (allow Tanglish & en-IN Latin text)
            if lang_code not in ("en-IN", "tanglish") and parsed.get("response_text"):
                rt = str(parsed["response_text"])
                latin_chars = sum(1 for c in rt if "a" <= c.lower() <= "z")
                indic_chars = sum(1 for c in rt if ord(c) >= 0x0600)
                if latin_chars > 12 and indic_chars == 0:
                    parsed["response_text"] = ""
                    parsed["language_mismatch_corrected"] = True
            return parsed
    except Exception:
        return None


def translate_with_gemini(text: str, target_lang_code: str) -> Optional[str]:
    """Translate an existing voice response into target_lang_code preserving all numbers, names & prices."""
    api_key = _get_api_key()
    if not api_key or not text:
        return None
    pack = get_pack(target_lang_code)
    prompt = (
        f"Translate the following shopkeeper assistant message strictly into {pack['name']} ({target_lang_code}) "
        f"using native script ({pack['native']}). Keep ALL product names, customer names, quantities, prices, "
        "dates, and currency amounts 100% identical. Do NOT add Hinglish, Tanglish, or extra English words. "
        f"Return ONLY the translated sentence.\n\nMessage: {text}"
    )
    url = GEMINI_ENDPOINT.format(model=GEMINI_MODEL)
    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(url, params={"key": api_key}, json={"contents": [{"role": "user", "parts": [{"text": prompt}]}]})
            if resp.status_code != 200:
                return None
            return resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
    except Exception:
        return None
