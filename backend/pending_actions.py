"""
Strict Two-Phase Action Confirmation & Pending Action Memory for Vani ERP.
Every mutating action is prepared with a unique pending_action_id, bound to
(user_id, session_id, business_id), and verified on execution.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from .db import get_connection, resolve_shop_id, transaction, utc_now_iso

DEFAULT_PENDING_TTL_SECONDS = 300


def _parse_iso(ts: str) -> datetime:
    dt = datetime.fromisoformat(ts)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def create_pending_action(
    db_path: str,
    *,
    user: Optional[Dict[str, Any]],
    session_id: str,
    tool_name: str,
    args: Dict[str, Any],
    ttl_seconds: int = DEFAULT_PENDING_TTL_SECONDS,
) -> Dict[str, Any]:
    business_id = resolve_shop_id(user)
    uid = int(user["sub"]) if user and user.get("sub") else None
    uname = (user or {}).get("username") or "shopkeeper"
    sess = str(session_id or "default")
    pa_id = f"pa_{uuid.uuid4().hex[:16]}"
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    exp_iso = (now_dt + timedelta(seconds=max(1, int(ttl_seconds)))).isoformat()
    args_json = json.dumps(args or {}, ensure_ascii=False)

    with transaction(db_path) as conn:
        # Supersede any prior pending action in the same (business, session)
        conn.execute(
            """
            UPDATE pending_actions
            SET confirmation_status = 'superseded'
            WHERE business_id = ? AND session_id = ? AND confirmation_status = 'pending'
            """,
            (business_id, sess),
        )
        conn.execute(
            """
            INSERT INTO pending_actions (
                id, user_id, username, session_id, business_id,
                tool_name, args_json, created_at, expires_at,
                confirmation_status, execution_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'not_executed')
            """,
            (pa_id, uid, uname, sess, business_id, tool_name, args_json, now_iso, exp_iso),
        )
    return {
        "id": pa_id,
        "user_id": uid,
        "username": uname,
        "session_id": sess,
        "business_id": business_id,
        "tool_name": tool_name,
        "args": args or {},
        "created_at": now_iso,
        "expires_at": exp_iso,
        "confirmation_status": "pending",
        "execution_status": "not_executed",
    }


def get_pending_action(db_path: str, pending_action_id: str) -> Optional[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        row = conn.execute("SELECT * FROM pending_actions WHERE id = ?", (pending_action_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["args"] = json.loads(d["args_json"]) if d.get("args_json") else {}
        d["result"] = json.loads(d["result_json"]) if d.get("result_json") else None
        return d
    finally:
        conn.close()


def get_active_pending_for_session(
    db_path: str,
    *,
    user: Optional[Dict[str, Any]],
    session_id: str,
) -> Optional[Dict[str, Any]]:
    business_id = resolve_shop_id(user)
    sess = str(session_id or "default")
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            """
            SELECT * FROM pending_actions
            WHERE business_id = ? AND session_id = ? AND confirmation_status = 'pending'
            ORDER BY created_at DESC LIMIT 1
            """,
            (business_id, sess),
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        if _parse_iso(d["expires_at"]) <= datetime.now(timezone.utc):
            with transaction(db_path) as wconn:
                wconn.execute("UPDATE pending_actions SET confirmation_status = 'expired' WHERE id = ?", (d["id"],))
            return None
        d["args"] = json.loads(d["args_json"]) if d.get("args_json") else {}
        return d
    finally:
        conn.close()


def cancel_active_pending_for_session(
    db_path: str,
    *,
    user: Optional[Dict[str, Any]],
    session_id: str,
) -> int:
    business_id = resolve_shop_id(user)
    sess = str(session_id or "default")
    with transaction(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE pending_actions
            SET confirmation_status = 'cancelled'
            WHERE business_id = ? AND session_id = ? AND confirmation_status = 'pending'
            """,
            (business_id, sess),
        )
        return cur.rowcount


def cancel_pending_action(
    db_path: str,
    pending_action_id: str,
    *,
    user: Optional[Dict[str, Any]],
    session_id: Optional[str] = None,
) -> Dict[str, Any]:
    pa = get_pending_action(db_path, pending_action_id)
    if not pa:
        raise LookupError(f"Pending action '{pending_action_id}' not found.")
    business_id = resolve_shop_id(user)
    if int(pa["business_id"]) != business_id:
        raise PermissionError("Cross-business access to pending action is forbidden.")
    if session_id and pa["session_id"] != str(session_id):
        raise PermissionError("Pending action belongs to a different session.")
    with transaction(db_path) as conn:
        conn.execute(
            "UPDATE pending_actions SET confirmation_status = 'cancelled' WHERE id = ? AND confirmation_status = 'pending'",
            (pending_action_id,),
        )
    return {"ok": True, "status": "cancelled", "pending_action_id": pending_action_id}


def validate_and_claim_pending_action(
    db_path: str,
    pending_action_id: str,
    *,
    user: Optional[Dict[str, Any]],
    session_id: Optional[str] = None,
) -> Dict[str, Any]:
    pa = get_pending_action(db_path, pending_action_id)
    if not pa:
        raise LookupError(f"Pending action '{pending_action_id}' not found.")

    business_id = resolve_shop_id(user)
    if int(pa["business_id"]) != business_id:
        raise PermissionError("Cross-business confirmation rejected.")

    if session_id is not None and pa["session_id"] != str(session_id):
        raise PermissionError("Confirmation from a different session is rejected.")

    req_uid = int(user["sub"]) if user and user.get("sub") else None
    if pa["user_id"] is not None and req_uid is not None and int(pa["user_id"]) != req_uid:
        raise PermissionError("Confirmation belongs to a different user.")

    if pa["confirmation_status"] == "confirmed" and pa["execution_status"] == "executed":
        return {"already_executed": True, "pending_action": pa}

    if pa["confirmation_status"] == "cancelled":
        raise ValueError("Pending action was cancelled.")
    if pa["confirmation_status"] == "superseded":
        raise ValueError("Pending action was superseded by a newer request.")
    if pa["confirmation_status"] == "expired" or _parse_iso(pa["expires_at"]) <= datetime.now(timezone.utc):
        with transaction(db_path) as conn:
            conn.execute("UPDATE pending_actions SET confirmation_status = 'expired' WHERE id = ?", (pending_action_id,))
        raise ValueError("Pending action has expired. Please request the action again.")

    return {"already_executed": False, "pending_action": pa}


def mark_pending_executed(db_path: str, pending_action_id: str, result: Dict[str, Any]) -> None:
    with transaction(db_path) as conn:
        conn.execute(
            """
            UPDATE pending_actions
            SET confirmation_status = 'confirmed', execution_status = 'executed', result_json = ?
            WHERE id = ?
            """,
            (json.dumps(result, ensure_ascii=False, default=str), pending_action_id),
        )


def mark_pending_failed(db_path: str, pending_action_id: str, error_msg: str) -> None:
    with transaction(db_path) as conn:
        conn.execute(
            """
            UPDATE pending_actions
            SET execution_status = 'failed', result_json = ?
            WHERE id = ?
            """,
            (json.dumps({"error": error_msg}, ensure_ascii=False), pending_action_id),
        )
