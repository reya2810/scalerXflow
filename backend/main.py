"""
Dukaan Dost — FastAPI Backend & WebSocket Voice Server
Serves REST APIs, WebSocket /ws/voice, Controlled SQL Engine, and Static PWA Frontend.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from .ai_engine import interpret_command, translate_replay_response, validate_nano_intent
from .auth import create_access_token, get_current_user, get_optional_user, hash_password, require_admin, verify_password
from .pending_actions import (
    cancel_active_pending_for_session,
    cancel_pending_action,
    create_pending_action,
    get_active_pending_for_session,
    mark_pending_executed,
    mark_pending_failed,
    validate_and_claim_pending_action,
)
from .tool_registry import execute_registered_tool, list_permitted_tools
from .db import (
    execute_add_product,
    execute_controlled_alter,
    execute_customer_payment,
    execute_delete_record,
    execute_expense,
    execute_price_update,
    execute_return,
    execute_sale,
    execute_stock_delivery,
    execute_supplier_payment,
    find_or_create_customer,
    get_connection,
    get_dashboard_and_analytics,
    get_db_path,
    get_diagnostics_report,
    init_db,
    log_audit,
    log_error_event,
    resolve_shop_id,
    transaction,
    utc_now_iso,
)
from .gemini_adapter import GEMINI_MODEL, is_gemini_configured
from .i18n import render_msg
from .pricing import calculate_bill
from .products_service import (
    SAMPLE_CSV_TEMPLATE,
    adjust_stock,
    archive_or_delete_product,
    commit_bulk_rows,
    create_category,
    edit_product,
    get_alerts,
    get_product_analysis,
    get_product_detail,
    list_categories,
    parse_csv_rows,
    rename_category,
    review_alert,
    search_products,
    validate_bulk_rows,
)
from .speech_registry import get_registry
from .tts_engine import synthesize_tts_wav

ROOT_DIR = os.path.dirname(os.path.dirname(__file__))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db(get_db_path())
    yield


app = FastAPI(title="Dukaan Dost API", version="2.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- Pydantic Schemas ----------

class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    full_name: str = Field(min_length=2, max_length=80)
    shop_name: str = Field(default="Apna Kirana Store", max_length=100)
    password: str = Field(min_length=4, max_length=100)
    role: str = Field(default="owner")


class LoginRequest(BaseModel):
    username: str
    password: str


class InterpretRequest(BaseModel):
    text: str
    lang: str = "en-IN"
    selected_language: Optional[str] = None
    response_language: Optional[str] = None
    speech_recognition_language: Optional[str] = None
    tts_language: Optional[str] = None
    conversation_id: str = "default"
    request_id: str = ""
    confidence: float = 1.0
    pending: Optional[Dict[str, Any]] = None
    last_saved: Optional[Dict[str, Any]] = None


class TranslateReplayRequest(BaseModel):
    text: str
    source_lang: str = "en-IN"
    target_lang: str = "en-IN"
    replay_meta: Optional[Dict[str, Any]] = None


class NanoValidateRequest(BaseModel):
    nano_json: Dict[str, Any]
    original_text: str = ""
    lang: str = "en-IN"
    provider: str = "gemini_nano_android_aicore"


class VoiceTtsRequest(BaseModel):
    text: str
    lang_code: str = "en-IN"
    language: Optional[str] = None
    selected_language: Optional[str] = None
    response_language: Optional[str] = None
    tts_language: Optional[str] = None
    conversation_id: str = "default"
    request_id: str = ""
    speed: float = 0.92


class ClientErrorLogRequest(BaseModel):
    request_id: str = ""
    endpoint: str
    error_category: str
    http_status: int = 0
    language: str = "en-IN"
    recovery_status: str = "reported"


class ExecuteActionRequest(BaseModel):
    structured_json: Dict[str, Any] = Field(default_factory=dict)
    confirmed: bool = False
    pending_action_id: Optional[str] = Field(default=None, max_length=64)
    session_id: Optional[str] = Field(default=None, max_length=128)
    client_tx_id: Optional[str] = None
    lang: str = "en-IN"


class ConfirmActionRequest(BaseModel):
    pending_action_id: str = Field(min_length=1, max_length=64)
    action: str = Field(default="confirm", pattern=r"^(confirm|cancel)$")
    session_id: str = Field(default="default", max_length=128)
    client_tx_id: Optional[str] = None
    lang: str = "en-IN"


class ProductCreate(BaseModel):
    name: str
    brand: str = ""
    category: str = "Other Products"
    description: str = ""
    unit: str = "packet"
    purchase_price: float = 0
    selling_price: float = 0
    current_stock: float = 0
    min_stock: float = 5
    barcode: str = ""
    image_data: str = ""
    expiry_date: str = ""
    product_action: str = "auto"
    supplier_name: Optional[str] = None


class ProductEditRequest(BaseModel):
    name: Optional[str] = None
    brand: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    unit: Optional[str] = None
    purchase_price: Optional[float] = None
    selling_price: Optional[float] = None
    min_stock: Optional[float] = None
    barcode: Optional[str] = None
    expiry_date: Optional[str] = None
    supplier_name: Optional[str] = None


class StockAdjustRequest(BaseModel):
    movement_type: str
    quantity: float
    reason: str = ""
    client_tx_id: Optional[str] = None


class CategoryRequest(BaseModel):
    name: str


class BulkImportRequest(BaseModel):
    csv_text: Optional[str] = None
    rows: Optional[List[Dict[str, Any]]] = None
    confirmed: bool = False


class AlertReviewRequest(BaseModel):
    product_id: int
    alert_type: str
    note: str = ""


class CustomerCreate(BaseModel):
    name: str
    phone: str = ""
    balance: float = 0


class SupplierCreate(BaseModel):
    name: str
    phone: str = ""
    balance: float = 0
    notes: str = ""


class SyncBatchRequest(BaseModel):
    items: List[Dict[str, Any]]
    confirmed: bool = True


class BillingCalculateRequest(BaseModel):
    items: List[Dict[str, Any]]
    discount: float = 0
    tax_percent: float = 0
    payment_mode: Optional[str] = "cash"
    amount_paid: Optional[float] = None
    cash_paid: float = 0
    upi_paid: float = 0


class AlterMigrationRequest(BaseModel):
    table_name: str
    column_name: str
    column_type: str = "TEXT"


# ---------- Auth Routes ----------

@app.post("/api/auth/register")
def register(req: RegisterRequest):
    role = req.role if req.role in ("owner", "family") else "owner"
    with transaction(get_db_path()) as conn:
        exists = conn.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (req.username,)).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail="Username already exists.")
        now = utc_now_iso()
        cur = conn.execute(
            "INSERT INTO users (username, full_name, shop_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (req.username.strip(), req.full_name.strip(), req.shop_name.strip(), role, hash_password(req.password), now),
        )
        user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone())
        log_audit(conn, user["id"], user["username"], "INSERT", "users", user["id"], "Registered new user", {"role": role})
    token = create_access_token(user)
    return {
        "access_token": token,
        "user": {"id": user["id"], "username": user["username"], "full_name": user["full_name"], "shop_name": user["shop_name"], "role": user["role"]},
    }


@app.post("/api/auth/login")
def login(req: LoginRequest):
    conn = get_connection(get_db_path())
    try:
        row = conn.execute("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", (req.username.strip(),)).fetchone()
        if not row or not verify_password(req.password, row["password_hash"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")
        user = dict(row)
        token = create_access_token(user)
        return {
            "access_token": token,
            "user": {"id": user["id"], "username": user["username"], "full_name": user["full_name"], "shop_name": user["shop_name"], "role": user["role"]},
        }
    finally:
        conn.close()


@app.get("/api/auth/me")
def me(user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


# ---------- AI Voice/SQL Pipeline ----------

def _has_websocket_driver() -> bool:
    for mod in ("websockets", "wsproto"):
        try:
            __import__(mod)
            return True
        except ImportError:
            continue
    return False


@app.get("/api/health")
def health_check():
    db_ok = False
    try:
        conn = get_connection(get_db_path())
        try:
            conn.execute("SELECT 1").fetchone()
            db_ok = True
        finally:
            conn.close()
    except Exception:
        db_ok = False
    return {
        "status": "ok" if db_ok else "degraded",
        "db": "sqlite",
        "db_connected": db_ok,
        "websocket_supported": _has_websocket_driver(),
    }


@app.get("/favicon.ico")
def serve_favicon():
    return Response(status_code=204)


@app.get("/api/ai/status")
def ai_status():
    return {
        "gemini_cloud_configured": is_gemini_configured(),
        "cloud_model": GEMINI_MODEL,
        "hybrid_architecture": "android_aicore_nano + cloud_gemini_fallback",
        "websocket_supported": _has_websocket_driver(),
        "streaming_supported": True,
        "siri_voice_agent": True,
    }


def _split_speech_sentences(text: str) -> List[str]:
    clean = str(text or "").strip()
    if not clean:
        return []
    # Split on sentence-ending punctuation followed by whitespace (without breaking decimals like 12.50)
    parts = re.split(r"(?<!\d)(?<=[.!?।॥])\s+|\n+", clean)
    return [p.strip() for p in parts if p and p.strip()]


@app.get("/api/agent/tools")
def api_list_agent_tools(user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    return {"tools": list_permitted_tools(user)}


class AgentToolExecuteRequest(BaseModel):
    tool_name: str = Field(min_length=1, max_length=64)
    arguments: Dict[str, Any] = Field(default_factory=dict)
    confirmed: bool = False
    pending_action_id: Optional[str] = Field(default=None, max_length=64)
    session_id: str = Field(default="default", max_length=128)
    idempotency_key: Optional[str] = Field(default=None, max_length=128)


@app.post("/api/agent/tool")
def api_execute_agent_tool(req: AgentToolExecuteRequest, user: Dict[str, Any] = Depends(get_current_user)):
    db_path = get_db_path()
    try:
        if req.pending_action_id and req.confirmed:
            claim = validate_and_claim_pending_action(
                db_path,
                req.pending_action_id,
                user=user,
                session_id=req.session_id,
            )
            if claim["already_executed"]:
                return {
                    "ok": True,
                    "status": "duplicate_prevented",
                    "duplicate": True,
                    "pending_action_id": req.pending_action_id,
                    "tool": claim["pending_action"]["tool_name"],
                    "verified": True,
                    "result": claim["pending_action"]["result"],
                }
            pa = claim["pending_action"]
            res = execute_registered_tool(
                pa["tool_name"],
                pa["args"],
                user=user,
                confirmed=True,
                idempotency_key=req.idempotency_key or req.pending_action_id,
                db_path=db_path,
            )
            mark_pending_executed(db_path, req.pending_action_id, res.get("result") or res)
            res["pending_action_id"] = req.pending_action_id
            return res

        res = execute_registered_tool(
            req.tool_name,
            req.arguments,
            user=user,
            confirmed=req.confirmed,
            idempotency_key=req.idempotency_key,
            db_path=db_path,
        )
        if res.get("requires_confirmation") and not req.confirmed:
            pa = create_pending_action(
                db_path,
                user=user,
                session_id=req.session_id,
                tool_name=req.tool_name,
                args=res.get("proposed_action") or req.arguments,
            )
            res["pending_action_id"] = pa["id"]
            res["expires_at"] = pa["expires_at"]
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except (ValueError, LookupError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/voice/stt")
def api_voice_stt(_user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    # Explicit server capability declaration for backend STT fallback abstraction
    raise HTTPException(
        status_code=501,
        detail="Backend batch STT is optional; configure Groq Whisper or Sarvam STT upload adapter when not using browser Web Speech API.",
    )


def _apply_pending_action_lifecycle(
    res: Dict[str, Any],
    *,
    user: Optional[Dict[str, Any]],
    session_id: str,
    raw_text: str,
    db_path: str,
) -> Dict[str, Any]:
    lower = (raw_text or "").strip().lower()
    lang = res.get("language") or "en-IN"
    if res.get("requires_confirmation") and res.get("structured_json"):
        pa = create_pending_action(
            db_path,
            user=user,
            session_id=session_id,
            tool_name=res.get("tool_used") or res.get("intent") or "structured_action",
            args=res["structured_json"],
        )
        res["pending_action_id"] = pa["id"]
        res["expires_at"] = pa["expires_at"]
        return res

    if res.get("status") == "cancelled":
        cancel_active_pending_for_session(db_path, user=user, session_id=session_id)
        return res

    if res.get("intent") == "UNKNOWN_COMMAND":
        if re.match(r"^\s*(?:no|nope|cancel|stop|nahi|venda|vendam|வேண்டாம்|ரத்து|नहीं)\s*[.!?]*$", lower):
            cancelled = cancel_active_pending_for_session(db_path, user=user, session_id=session_id)
            if cancelled:
                res["status"] = "cancelled"
                res["speech_text"] = render_msg(lang, "cancelled")
                res["requires_confirmation"] = False
                return res
        elif re.match(r"^\s*(?:yes|yeah|yep|ok|okay|confirm|haan|ha|aama|aam|சரி|ஆம்|हाँ)\s*[.!?]*$", lower):
            active = get_active_pending_for_session(db_path, user=user, session_id=session_id)
            res["requires_confirmation"] = False
            if not active:
                res["status"] = "no_pending_action"
                res["speech_text"] = "No active pending action to confirm."
            else:
                res["status"] = "confirm"
                res["requires_confirmation"] = True
                res["pending_action_id"] = active["id"]
                res["structured_json"] = active["args"]
            return res
    return res


@app.post("/api/voice/stream")
async def voice_stream(req: InterpretRequest, request: Request, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    sel_lang = req.selected_language or req.lang
    if req.response_language and req.response_language != sel_lang:
        log_error_event("/api/voice/stream", "language_mismatch", 400, sel_lang, "blocked_mismatch", req.request_id, resolve_shop_id(user), get_db_path())
        raise HTTPException(status_code=400, detail=f"Response language ({req.response_language}) must match selected language ({sel_lang}).")

    session_id = req.conversation_id or "default"
    turn_id = f"{session_id}:{req.request_id or 'turn'}"

    def _sse(event_name: str, payload: Dict[str, Any]) -> str:
        enriched = {"session_id": session_id, "turn_id": turn_id, **payload}
        return f"event: {event_name}\ndata: {json.dumps(enriched, ensure_ascii=False)}\n\n"

    async def event_generator():
        import time as _time
        t0 = _time.monotonic()
        req_id = req.request_id or ""
        yield _sse("status", {"stage": "UNDERSTANDING", "request_id": req_id})
        if await request.is_disconnected():
            return

        yield _sse("status", {"stage": "THINKING", "request_id": req_id})
        try:
            result = await asyncio.to_thread(
                interpret_command,
                req.text,
                lang=sel_lang,
                selected_language=sel_lang,
                speech_recognition_language=req.speech_recognition_language or sel_lang,
                tts_language=req.tts_language or sel_lang,
                conversation_id=session_id,
                request_id=req_id,
                confidence=req.confidence,
                pending=req.pending,
                last_saved=req.last_saved,
                shop_id=resolve_shop_id(user),
                db_path=get_db_path(),
            )
            result = _apply_pending_action_lifecycle(
                result,
                user=user,
                session_id=session_id,
                raw_text=req.text,
                db_path=get_db_path(),
            )
            if await request.is_disconnected():
                return

            yield _sse("plan", {
                "steps": result.get("plan_steps", []),
                "tool_used": result.get("tool_used"),
                "verified": bool(result.get("verified", True)),
                "requires_confirmation": bool(result.get("requires_confirmation")),
                "request_id": req_id,
            })

            speech_text = str(result.get("speech_text") or "").strip()
            sentences = _split_speech_sentences(speech_text)
            active_lang = result.get("response_language") or result.get("language") or sel_lang
            for idx, sentence in enumerate(sentences):
                if await request.is_disconnected():
                    return
                yield _sse("sentence", {
                    "sentence": sentence,
                    "index": idx,
                    "language": active_lang,
                    "request_id": req_id,
                })

            total_ms = round((_time.monotonic() - t0) * 1000, 1)
            result["telemetry"] = {
                "provider": result.get("ai_provider") or "dukaan_sql_engine",
                "request_id": req_id,
                "session_id": session_id,
                "turn_id": turn_id,
                "total_latency_ms": total_ms,
                "completion_status": "awaiting_confirmation" if result.get("requires_confirmation") else "completed",
                "verified": bool(result.get("verified", True)),
            }
            yield _sse("final", result)
        except Exception as exc:
            log_error_event("/api/voice/stream", "stream_exception", 500, sel_lang, "reported", req_id, resolve_shop_id(user), get_db_path())
            yield _sse("error", {"detail": str(exc), "request_id": req_id})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/ai/interpret")
def ai_interpret(req: InterpretRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    sel_lang = req.selected_language or req.lang
    if req.response_language and req.response_language != sel_lang:
        log_error_event("/api/ai/interpret", "language_mismatch", 400, sel_lang, "blocked_mismatch", req.request_id, resolve_shop_id(user), get_db_path())
        raise HTTPException(status_code=400, detail=f"Response language ({req.response_language}) must match selected language ({sel_lang}).")
    if not (req.text or "").strip():
        return {
            "status": "asr_error",
            "error": True,
            "intent": "ASR_ERROR",
            "language": sel_lang,
            "speech_text": "Could not hear clearly. Please speak again.",
            "requires_confirmation": False,
        }
    try:
        session_id = req.conversation_id or "default"
        db_path = get_db_path()
        res = interpret_command(
            req.text,
            lang=sel_lang,
            selected_language=sel_lang,
            speech_recognition_language=req.speech_recognition_language or sel_lang,
            tts_language=req.tts_language or sel_lang,
            conversation_id=session_id,
            request_id=req.request_id or "",
            confidence=req.confidence,
            pending=req.pending,
            last_saved=req.last_saved,
            shop_id=resolve_shop_id(user),
            db_path=db_path,
        )
        return _apply_pending_action_lifecycle(
            res,
            user=user,
            session_id=session_id,
            raw_text=req.text,
            db_path=db_path,
        )
    except Exception as exc:
        log_error_event("/api/ai/interpret", "interpret_exception", 500, sel_lang, "reported", req.request_id, resolve_shop_id(user), get_db_path())
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/ai/validate_nano")
def ai_validate_nano(req: NanoValidateRequest, _user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    return validate_nano_intent(
        nano_json=req.nano_json,
        original_text=req.original_text,
        lang=req.lang,
        provider=req.provider,
        db_path=get_db_path(),
    )


@app.post("/api/ai/translate_replay")
def ai_translate_replay(req: TranslateReplayRequest):
    return translate_replay_response(
        text=req.text,
        target_lang=req.target_lang,
        source_lang=req.source_lang,
        replay_meta=req.replay_meta,
    )


def _execute_structured(payload: Dict[str, Any], user: Optional[Dict[str, Any]], client_tx_id: Optional[str], lang: str = "en-IN") -> Dict[str, Any]:
    data = dict(payload)
    if client_tx_id and not data.get("client_tx_id"):
        data["client_tx_id"] = client_tx_id
    intent = data.get("intent")

    if intent == "sale":
        res = execute_sale(data, user=user, db_path=get_db_path())
        s = res["sale"]
        tot = res.get("total_amount", s["total_amount"])
        detail = f"{s['qty']:g} {s['product_name']} (₹{tot:g})"
        return {
            "ok": True, "intent": intent, "result": res,
            "speech_text": render_msg(lang, "saved", detail=detail),
            "replay_meta": {
                "key": "saved",
                "vars": {
                    "detail": detail,
                    "tx_id": s.get("id"),
                    "date": s.get("created_at", ""),
                    "amount": tot,
                },
            },
            "last_saved": {"intent": "sale", "product": s["product_name"], "qty": s["qty"], "unit": s.get("unit", "packet")},
        }
    if intent == "stock_delivery":
        res = execute_stock_delivery(data, user=user, db_path=get_db_path())
        if res.get("duplicate"):
            d = res["delivery"]
            detail = f"{d['qty']:g}"
            ls = {"intent": "stock_delivery", "qty": d["qty"]}
        else:
            detail = f"+{res['added_qty']:g} {res['product']} ({res['new_stock']:g} {res['unit']})"
            ls = {"intent": "stock_delivery", "product": res["product"], "qty": res["added_qty"], "unit": res["unit"]}
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}, "last_saved": ls}
    if intent in ("add_product", "update_product"):
        res = execute_add_product(data, user=user, db_path=get_db_path())
        p = res["product"]
        detail = f"{p['name']} (₹{p['selling_price']:g}, {p['current_stock']:g} {p['unit']})"
        return {
            "ok": True, "intent": intent, "result": res,
            "speech_text": render_msg(lang, "saved", detail=detail),
            "replay_meta": {"key": "saved", "vars": {"detail": detail}},
            "last_saved": {"intent": "add_product", "product": p["name"], "qty": p["current_stock"], "unit": p["unit"], "selling_price": p["selling_price"]},
        }
    if intent == "delete_product":
        if user and user.get("role") not in ("owner", "admin"):
            raise PermissionError("Only owner or admin role may delete products.")
        shop_id = resolve_shop_id(user)
        conn = get_connection(get_db_path())
        try:
            row = conn.execute("SELECT id FROM products WHERE shop_id = ? AND LOWER(name)=LOWER(?) AND archived_at IS NULL", (shop_id, str(data.get("item") or ""))).fetchone()
            if not row:
                raise LookupError("Product not found.")
            pid = row["id"]
        finally:
            conn.close()
        res = execute_delete_record("products", pid, True, user or {"sub": "1", "username": "shopkeeper", "role": "owner"}, get_db_path())
        detail = str(data.get("item"))
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "add_customer":
        with transaction(get_db_path()) as conn:
            c = find_or_create_customer(conn, str(data.get("customer") or ""), str(data.get("phone") or ""))
        detail = c["name"]
        return {"ok": True, "intent": intent, "result": {"customer": c}, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "customer_payment":
        res = execute_customer_payment(data, user=user, db_path=get_db_path())
        amt = res["payment"]["amount"] if res.get("duplicate") else res["amount"]
        detail = f"{res.get('customer', '')} ₹{amt:g}".strip()
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "supplier_payment":
        res = execute_supplier_payment(data, user=user, db_path=get_db_path())
        amt = res["payment"]["amount"] if res.get("duplicate") else res["amount"]
        detail = f"{res.get('supplier', '')} ₹{amt:g}".strip()
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "expense":
        res = execute_expense(data, user=user, db_path=get_db_path())
        exp = res["expense"] if res.get("duplicate") else res
        detail = f"{exp['note']} ₹{exp['amount']:g}"
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "update_price":
        if user and user.get("role") not in ("owner", "admin"):
            raise PermissionError("Only owner or admin role may change product prices.")
        res = execute_price_update(data, user=user, db_path=get_db_path())
        detail = f"{res['product']} ₹{res['new_price']:g}"
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}
    if intent == "record_return":
        res = execute_return(data, user=user, db_path=get_db_path())
        detail = f"{res['qty']:g} {res['product']} (₹{res['refund_amount']:g})"
        return {"ok": True, "intent": intent, "result": res, "speech_text": render_msg(lang, "saved", detail=detail), "replay_meta": {"key": "saved", "vars": {"detail": detail}}}

    raise HTTPException(status_code=400, detail=f"Unsupported executable intent: {intent}")


@app.post("/api/ai/execute")
def ai_execute(req: ExecuteActionRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    if not req.confirmed:
        raise HTTPException(status_code=400, detail="Transaction cannot be saved without explicit user confirmation.")
    db_path = get_db_path()
    try:
        if req.pending_action_id:
            claim = validate_and_claim_pending_action(
                db_path,
                req.pending_action_id,
                user=user,
                session_id=req.session_id,
            )
            if claim["already_executed"]:
                cached = dict(claim["pending_action"]["result"] or {})
                cached["duplicate"] = True
                cached["status"] = "duplicate_prevented"
                cached["pending_action_id"] = req.pending_action_id
                return cached
            pa = claim["pending_action"]
            try:
                out = _execute_structured(
                    pa["args"],
                    user,
                    req.client_tx_id or req.pending_action_id,
                    lang=req.lang,
                )
                mark_pending_executed(db_path, req.pending_action_id, out)
                out["pending_action_id"] = req.pending_action_id
                return out
            except Exception as exc:
                mark_pending_failed(db_path, req.pending_action_id, str(exc))
                raise
        return _execute_structured(req.structured_json, user, req.client_tx_id, lang=req.lang)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except (ValueError, LookupError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/ai/confirm")
def ai_confirm(req: ConfirmActionRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    db_path = get_db_path()
    try:
        if req.action == "cancel":
            return cancel_pending_action(db_path, req.pending_action_id, user=user, session_id=req.session_id)
        claim = validate_and_claim_pending_action(
            db_path,
            req.pending_action_id,
            user=user,
            session_id=req.session_id,
        )
        if claim["already_executed"]:
            cached = dict(claim["pending_action"]["result"] or {})
            cached["duplicate"] = True
            cached["status"] = "duplicate_prevented"
            cached["pending_action_id"] = req.pending_action_id
            return cached
        pa = claim["pending_action"]
        try:
            out = _execute_structured(
                pa["args"],
                user,
                req.client_tx_id or req.pending_action_id,
                lang=req.lang,
            )
            mark_pending_executed(db_path, req.pending_action_id, out)
            out["pending_action_id"] = req.pending_action_id
            return out
        except Exception as exc:
            mark_pending_failed(db_path, req.pending_action_id, str(exc))
            raise
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except (ValueError, LookupError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/billing/calculate")
def billing_calculate(req: BillingCalculateRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    # Price overrides require owner or admin authorization when authenticated as family staff
    if user and user.get("role") not in ("owner", "admin"):
        if any(it.get("override_price") for it in req.items):
            raise HTTPException(status_code=403, detail="Only owner or admin can override product prices.")
    conn = get_connection(get_db_path())
    try:
        return calculate_bill(
            conn,
            raw_items=req.items,
            discount_amount=req.discount,
            tax_percent=req.tax_percent,
            payment_mode=req.payment_mode,
            amount_paid=req.amount_paid,
            cash_paid=req.cash_paid,
            upi_paid=req.upi_paid,
        )
    finally:
        conn.close()


@app.get("/api/languages/capabilities")
def language_capabilities():
    return {
        "gemini_configured": is_gemini_configured(),
        "languages": get_registry(),
    }


class VoiceRespondRequest(BaseModel):
    text: str = ""
    lang: str = "en-IN"
    selected_language: Optional[str] = None
    conversation_id: str = "default"
    request_id: str = ""
    confidence: float = 1.0
    include_audio: bool = True
    speed: float = 0.92


@app.post("/api/voice/respond")
def voice_respond(req: VoiceRespondRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    import base64 as _b64

    sel_lang = req.selected_language or req.lang
    if not (req.text or "").strip():
        return {
            "ok": False,
            "status": "asr_error",
            "error": True,
            "reply_text": "Could not hear clearly. Please speak again.",
            "reply_audio_b64": None,
        }
    session_id = req.conversation_id or "default"
    db_path = get_db_path()
    res = interpret_command(
        req.text,
        lang=sel_lang,
        selected_language=sel_lang,
        conversation_id=session_id,
        request_id=req.request_id or "",
        confidence=req.confidence,
        shop_id=resolve_shop_id(user),
        db_path=db_path,
    )
    res = _apply_pending_action_lifecycle(
        res,
        user=user,
        session_id=session_id,
        raw_text=req.text,
        db_path=db_path,
    )
    reply_text = str(res.get("speech_text") or "").strip()
    reply_audio_b64 = None
    tts_error = None
    if req.include_audio and reply_text:
        try:
            wav_bytes, _prov = synthesize_tts_wav(reply_text, lang_code=res.get("tts_language") or sel_lang, speed=req.speed)
            reply_audio_b64 = _b64.b64encode(wav_bytes).decode("ascii")
        except Exception as exc:
            tts_error = str(exc)
            log_error_event("/api/voice/respond", "tts_synthesis_failure", 500, sel_lang, "fallback_text_preserved", req.request_id, resolve_shop_id(user), db_path)
    return {
        "ok": True,
        **res,
        "reply_text": reply_text,
        "reply_audio_b64": reply_audio_b64,
        "tts_error": tts_error,
    }


@app.post("/api/voice/tts")
def voice_tts(req: VoiceTtsRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    base_lang = req.language or req.lang_code
    sel_lang = req.selected_language or base_lang
    resp_lang = req.response_language or sel_lang
    tts_lang = req.tts_language or sel_lang
    shop_id = resolve_shop_id(user)
    if sel_lang != resp_lang or sel_lang != tts_lang:
        log_error_event("/api/voice/tts", "language_mismatch", 400, sel_lang, "blocked_mismatch", req.request_id, shop_id, get_db_path())
        raise HTTPException(
            status_code=400,
            detail=f"Language lock mismatch: selected={sel_lang}, response={resp_lang}, tts={tts_lang}.",
        )
    try:
        wav_bytes, provider = synthesize_tts_wav(req.text, lang_code=sel_lang, speed=req.speed)
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={
                "X-TTS-Provider": provider,
                "X-TTS-Language": sel_lang,
                "X-Request-Id": req.request_id or "",
                "Cache-Control": "no-store",
            },
        )
    except ValueError as exc:
        log_error_event("/api/voice/tts", "tts_validation_error", 400, sel_lang, "reported", req.request_id, shop_id, get_db_path())
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        log_error_event("/api/voice/tts", "tts_synthesis_failure", 500, sel_lang, "fallback_offered", req.request_id, shop_id, get_db_path())
        raise HTTPException(status_code=500, detail=f"TTS synthesis failed: {exc}")


@app.websocket("/ws/voice")
async def websocket_voice(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            raw_msg = await ws.receive_text()
            msg = json.loads(raw_msg)
            action = msg.get("type", "interpret")
            if action == "interpret":
                res = interpret_command(
                    msg.get("text", ""),
                    lang=msg.get("lang", "en-IN"),
                    confidence=float(msg.get("confidence", 1.0)),
                    pending=msg.get("pending"),
                    db_path=get_db_path(),
                )
                await ws.send_json({"type": "interpret_result", **res})
            elif action == "execute":
                if not msg.get("confirmed"):
                    await ws.send_json({"type": "error", "detail": "Confirmation required."})
                else:
                    out = _execute_structured(msg.get("structured_json", {}), None, msg.get("client_tx_id"))
                    await ws.send_json({"type": "execute_result", **out})
    except WebSocketDisconnect:
        return


# ---------- Dashboard & Analytics ----------

@app.get("/api/dashboard")
def dashboard(user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    return get_dashboard_and_analytics(get_db_path(), shop_id=resolve_shop_id(user))


@app.get("/api/analytics")
def analytics(user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    return get_dashboard_and_analytics(get_db_path(), shop_id=resolve_shop_id(user))


# ---------- CRUD & Controlled SQL Queries ----------

@app.get("/api/categories")
def api_list_categories():
    return {"categories": list_categories(shop_id=1, db_path=get_db_path())}


@app.post("/api/categories")
def api_create_category(req: CategoryRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return {"category": create_category(req.name, shop_id=1, user=user, db_path=get_db_path())}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.put("/api/categories/{cat_id}")
def api_rename_category(cat_id: int, req: CategoryRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return {"category": rename_category(cat_id, req.name, shop_id=1, user=user, db_path=get_db_path())}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/products")
def list_products(
    search: Optional[str] = None,
    category: Optional[str] = None,
    stock_status: Optional[str] = None,
    low_only: bool = False,
    include_archived: bool = False,
):
    status_filter = "low" if low_only else stock_status
    prods = search_products(
        shop_id=1,
        search=search,
        category=category,
        stock_status=status_filter,
        include_archived=include_archived,
        db_path=get_db_path(),
    )
    return {"products": prods}


@app.post("/api/products")
def create_or_update_product(req: ProductCreate, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    res = execute_add_product(
        {
            "product_name": req.name,
            "brand": req.brand,
            "category": req.category,
            "description": req.description,
            "unit": req.unit,
            "purchase_price": req.purchase_price,
            "selling_price": req.selling_price,
            "opening_stock": req.current_stock,
            "min_stock": req.min_stock,
            "barcode": req.barcode,
            "image_data": req.image_data,
            "expiry_date": req.expiry_date,
            "supplier_name": req.supplier_name,
            "product_action": req.product_action,
        },
        user=user,
        db_path=get_db_path(),
    )
    return {"product": res["product"], "action": res.get("action", "saved")}


@app.get("/api/products/template/csv")
def api_sample_csv():
    return PlainTextResponse(
        content=SAMPLE_CSV_TEMPLATE,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=dukaan_dost_products_template.csv"},
    )


@app.post("/api/products/bulk/preview")
def api_bulk_preview(req: BulkImportRequest):
    rows = req.rows if req.rows is not None else (parse_csv_rows(req.csv_text or "") if req.csv_text else [])
    return validate_bulk_rows(rows, shop_id=1, db_path=get_db_path())


@app.post("/api/products/bulk/commit")
def api_bulk_commit(req: BulkImportRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    rows = req.rows if req.rows is not None else (parse_csv_rows(req.csv_text or "") if req.csv_text else [])
    try:
        return commit_bulk_rows(rows, confirmed=req.confirmed, shop_id=1, user=user, db_path=get_db_path())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/products/analysis/report")
def api_product_analysis(
    range: str = Query(default="30d"),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    lang: str = "en-IN",
):
    return get_product_analysis(range_key=range, date_from=date_from, date_to=date_to, lang=lang, shop_id=1, db_path=get_db_path())


@app.get("/api/products/{product_id}")
def api_get_product_detail(product_id: int):
    try:
        return get_product_detail(product_id, shop_id=1, db_path=get_db_path())
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.put("/api/products/{product_id}")
def api_edit_product(product_id: int, req: ProductEditRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return {"product": edit_product(product_id, req.model_dump(exclude_none=True), shop_id=1, user=user, db_path=get_db_path())}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/products/{product_id}/stock")
def api_adjust_stock(product_id: int, req: StockAdjustRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return adjust_stock(
            product_id,
            movement_type=req.movement_type,
            quantity=req.quantity,
            reason=req.reason,
            client_tx_id=req.client_tx_id,
            shop_id=1,
            user=user,
            db_path=get_db_path(),
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/products/{product_id}")
def api_archive_or_delete_product(product_id: int, confirm: bool = Query(default=False), user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return archive_or_delete_product(product_id, confirmed=confirm, shop_id=1, user=user, db_path=get_db_path())
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/alerts")
def api_get_alerts():
    return get_alerts(shop_id=1, db_path=get_db_path())


@app.post("/api/alerts/review")
def api_review_alert(req: AlertReviewRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    try:
        return review_alert(req.product_id, req.alert_type, note=req.note, shop_id=1, user=user, db_path=get_db_path())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/customers")
def list_customers():
    conn = get_connection(get_db_path())
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM customers ORDER BY balance DESC, name ASC").fetchall()]
        return {"customers": rows}
    finally:
        conn.close()


@app.post("/api/customers")
def create_customer(req: CustomerCreate, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    with transaction(get_db_path()) as conn:
        now = utc_now_iso()
        existing = conn.execute("SELECT id FROM customers WHERE LOWER(name)=LOWER(?)", (req.name.strip(),)).fetchone()
        if existing:
            conn.execute("UPDATE customers SET phone=?, updated_at=? WHERE id=?", (req.phone.strip(), now, existing["id"]))
            cid = existing["id"]
        else:
            cur = conn.execute(
                "INSERT INTO customers (name, phone, balance, total_purchases, updated_at) VALUES (?, ?, ?, 0, ?)",
                (req.name.strip(), req.phone.strip(), req.balance, now),
            )
            cid = cur.lastrowid
        uname = user["username"] if user else "shopkeeper"
        log_audit(conn, int(user["sub"]) if user else None, uname, "INSERT", "customers", cid, f"Saved customer {req.name}", req.model_dump())
        return {"customer": dict(conn.execute("SELECT * FROM customers WHERE id=?", (cid,)).fetchone())}


@app.get("/api/suppliers")
def list_suppliers():
    conn = get_connection(get_db_path())
    try:
        return {"suppliers": [dict(r) for r in conn.execute("SELECT * FROM suppliers ORDER BY balance DESC, name ASC").fetchall()]}
    finally:
        conn.close()


@app.post("/api/suppliers")
def create_supplier(req: SupplierCreate, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    with transaction(get_db_path()) as conn:
        now = utc_now_iso()
        cur = conn.execute(
            "INSERT INTO suppliers (name, phone, balance, notes, updated_at) VALUES (?, ?, ?, ?, ?)",
            (req.name.strip(), req.phone.strip(), req.balance, req.notes.strip(), now),
        )
        sid = cur.lastrowid
        uname = user["username"] if user else "shopkeeper"
        log_audit(conn, int(user["sub"]) if user else None, uname, "INSERT", "suppliers", sid, f"Created supplier {req.name}", req.model_dump())
        return {"supplier": dict(conn.execute("SELECT * FROM suppliers WHERE id=?", (sid,)).fetchone())}


@app.get("/api/transactions")
def list_transactions(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    tx_type: Optional[str] = None,
    customer: Optional[str] = None,
    product: Optional[str] = None,
    order_by: str = Query(default="newest", pattern="^(newest|amount_desc|amount_asc)$"),
):
    conn = get_connection(get_db_path())
    try:
        results: List[Dict[str, Any]] = []
        if tx_type in (None, "", "all", "sale", "udhaar"):
            where = ["1=1"]
            params: List[Any] = []
            if date_from:
                where.append("s.sale_date >= ?")
                params.append(date_from)
            if date_to:
                where.append("s.sale_date <= ?")
                params.append(date_to)
            if tx_type == "udhaar":
                where.append("s.payment_mode = 'udhaar'")
            if customer:
                where.append("LOWER(c.name) LIKE ?")
                params.append(f"%{customer.lower()}%")
            if product:
                where.append("LOWER(p.name) LIKE ?")
                params.append(f"%{product.lower()}%")
            sql = f"""
                SELECT s.id, 'sales' AS source_table, 'sale' AS tx_type, s.sale_date AS tx_date, s.created_at,
                       p.name || ' (' || s.qty || ' ' || p.unit || ')' AS title,
                       COALESCE(c.name, 'Walk-in') AS party, s.payment_mode AS mode, s.total_amount AS amount
                FROM sales s
                JOIN products p ON p.id = s.product_id
                LEFT JOIN customers c ON c.id = s.customer_id
                WHERE {' AND '.join(where)}
            """
            results.extend(dict(r) for r in conn.execute(sql, params).fetchall())

        if tx_type in (None, "", "all", "expense"):
            where = ["1=1"]
            params = []
            if date_from:
                where.append("expense_date >= ?")
                params.append(date_from)
            if date_to:
                where.append("expense_date <= ?")
                params.append(date_to)
            sql = f"""
                SELECT id, 'expenses' AS source_table, 'expense' AS tx_type, expense_date AS tx_date, created_at,
                       note AS title, category AS party, 'expense' AS mode, amount
                FROM expenses
                WHERE {' AND '.join(where)}
            """
            results.extend(dict(r) for r in conn.execute(sql, params).fetchall())

        if tx_type in (None, "", "all", "payment"):
            sql = """
                SELECT pay.id, 'payments' AS source_table, 'payment' AS tx_type, pay.payment_date AS tx_date, pay.created_at,
                       pay.note AS title, COALESCE(c.name, sup.name, '') AS party, pay.party_type AS mode, pay.amount
                FROM payments pay
                LEFT JOIN customers c ON c.id = pay.customer_id
                LEFT JOIN suppliers sup ON sup.id = pay.supplier_id
            """
            results.extend(dict(r) for r in conn.execute(sql).fetchall())

        if order_by == "amount_desc":
            results.sort(key=lambda x: float(x["amount"]), reverse=True)
        elif order_by == "amount_asc":
            results.sort(key=lambda x: float(x["amount"]))
        else:
            results.sort(key=lambda x: (x["tx_date"], x["created_at"]), reverse=True)
        return {"transactions": results[:100]}
    finally:
        conn.close()


@app.delete("/api/transactions/{table_name}/{record_id}")
def delete_transaction(
    table_name: str,
    record_id: int,
    confirm: bool = Query(default=False),
    user: Dict[str, Any] = Depends(get_current_user),
):
    try:
        return execute_delete_record(table_name, record_id, confirm, user, get_db_path())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@app.post("/api/sync")
def sync_offline_queue(req: SyncBatchRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    if not req.confirmed:
        raise HTTPException(status_code=400, detail="Confirmation required before syncing offline entries.")
    synced = []
    errors = []
    for entry in req.items:
        tx_id = entry.get("client_tx_id")
        payload = entry.get("structured_json") or entry
        try:
            res = _execute_structured(payload, user, tx_id)
            synced.append({"client_tx_id": tx_id, "duplicate": res["result"].get("duplicate", False)})
        except Exception as exc:
            errors.append({"client_tx_id": tx_id, "error": str(exc)})
    return {"synced": synced, "errors": errors}


# ---------- Admin & SQL Inspection ----------

@app.get("/api/admin/schema")
def admin_schema(_admin: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection(get_db_path())
    try:
        tables = [r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").fetchall()]
        schema = {}
        for t in tables:
            cols = [dict(c) for c in conn.execute(f"PRAGMA table_info({t})").fetchall()]
            cnt = conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            schema[t] = {"row_count": cnt, "columns": cols}
        indexes = [dict(r) for r in conn.execute("SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").fetchall()]
        migrations = [dict(r) for r in conn.execute("SELECT * FROM schema_migrations ORDER BY id DESC").fetchall()]
        return {"tables": schema, "indexes": indexes, "migrations": migrations}
    finally:
        conn.close()


@app.get("/api/admin/audit")
def admin_audit(_admin: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection(get_db_path())
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT 60").fetchall()]
        return {"audit_log": rows}
    finally:
        conn.close()


@app.post("/api/diagnostics/log")
def client_diagnostics_log(req: ClientErrorLogRequest, user: Optional[Dict[str, Any]] = Depends(get_optional_user)):
    log_error_event(
        endpoint=req.endpoint,
        error_category=req.error_category,
        http_status=req.http_status,
        language=req.language,
        recovery_status=req.recovery_status,
        request_id=req.request_id,
        shop_id=resolve_shop_id(user),
        db_path=get_db_path(),
    )
    return {"logged": True}


@app.get("/api/admin/diagnostics")
def admin_diagnostics(admin: Dict[str, Any] = Depends(require_admin)):
    report = get_diagnostics_report(shop_id=resolve_shop_id(admin), db_path=get_db_path())
    report["ai_status"] = {
        "gemini_cloud_configured": is_gemini_configured(),
        "cloud_model": GEMINI_MODEL,
        "websocket_supported": _has_websocket_driver(),
    }
    return report


@app.post("/api/admin/migrate")
def admin_migrate(req: AlterMigrationRequest, admin: Dict[str, Any] = Depends(require_admin)):
    try:
        return execute_controlled_alter(req.table_name, req.column_name, req.column_type, admin, get_db_path())
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------- Static Frontend Routes ----------

@app.get("/")
def serve_index():
    return FileResponse(os.path.join(ROOT_DIR, "index.html"))


@app.get("/index.html")
def serve_index_html():
    return FileResponse(os.path.join(ROOT_DIR, "index.html"))


@app.get("/styles.css")
def serve_css():
    return FileResponse(os.path.join(ROOT_DIR, "styles.css"), media_type="text/css")


@app.get("/manifest.json")
def serve_manifest():
    return FileResponse(os.path.join(ROOT_DIR, "manifest.json"), media_type="application/manifest+json")


@app.get("/sw.js")
def serve_sw():
    return FileResponse(os.path.join(ROOT_DIR, "sw.js"), media_type="application/javascript")


app.mount("/css", StaticFiles(directory=os.path.join(ROOT_DIR, "css")), name="css")
app.mount("/js", StaticFiles(directory=os.path.join(ROOT_DIR, "js")), name="js")
app.mount("/shared-voice-engine", StaticFiles(directory=os.path.join(ROOT_DIR, "shared-voice-engine")), name="shared_voice_engine")
