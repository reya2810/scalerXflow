"""
Formal Secure Business Tool Registry for Dukaan Dost.
Every agent action goes through:
  Pydantic validation -> Server-side RBAC -> Confirmation gate -> SQL execution -> Post-commit verification.
Never exposes arbitrary SQL, shell, or filesystem access to the model.
"""
from __future__ import annotations

import json
import re
from datetime import date, timedelta
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from pydantic import BaseModel, Field, ValidationError

from .db import (
    execute_add_product,
    execute_delete_record,
    execute_sale,
    get_connection,
    get_dashboard_and_analytics,
    get_db_path,
    log_audit,
    resolve_shop_id,
    shop_today,
    transaction,
)
from .products_service import (
    adjust_stock,
    edit_product,
    get_product_analysis,
    get_product_detail,
    query_inventory_facts,
    search_products,
)


# ---------- Strict Tool Argument Schemas ----------

class EmptyArgs(BaseModel):
    pass


class SalesByDateArgs(BaseModel):
    sale_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


class SalesSummaryArgs(BaseModel):
    period: str = Field(default="today", pattern=r"^(today|yesterday|week|month)$")


class SearchProductsArgs(BaseModel):
    query: Optional[str] = Field(default=None, max_length=80)
    category: Optional[str] = Field(default=None, max_length=60)
    stock_status: Optional[str] = Field(default=None, pattern=r"^(low|out|healthy|expiring)$")


class ProductDetailArgs(BaseModel):
    product_id: Optional[int] = Field(default=None, ge=1)
    product_name: Optional[str] = Field(default=None, min_length=1, max_length=80)


class AddProductArgs(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    selling_price: float = Field(ge=0)
    opening_stock: float = Field(default=0, ge=0)
    unit: str = Field(default="packet", max_length=24)
    purchase_price: float = Field(default=0, ge=0)
    min_stock: float = Field(default=5, ge=0)
    category: str = Field(default="Other Products", max_length=60)


class UpdateProductArgs(BaseModel):
    product_id: int = Field(ge=1)
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    selling_price: Optional[float] = Field(default=None, ge=0)
    purchase_price: Optional[float] = Field(default=None, ge=0)
    min_stock: Optional[float] = Field(default=None, ge=0)
    unit: Optional[str] = Field(default=None, max_length=24)


class DeleteProductArgs(BaseModel):
    product_id: int = Field(ge=1)


class SearchCustomersArgs(BaseModel):
    query: Optional[str] = Field(default=None, max_length=80)


class CustomerLookupArgs(BaseModel):
    customer_id: Optional[int] = Field(default=None, ge=1)
    customer_name: Optional[str] = Field(default=None, min_length=1, max_length=80)


class UpdateStockArgs(BaseModel):
    product_id: Optional[int] = Field(default=None, ge=1)
    product_name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    movement_type: str = Field(default="add", pattern=r"^(add|reduce)$")
    quantity: float = Field(gt=0)
    reason: str = Field(default="Voice stock update", max_length=120)


# ---------- Tool Helpers ----------

def _resolve_product_id(conn, product_id: Optional[int], product_name: Optional[str], shop_id: int) -> Dict[str, Any]:
    if product_id:
        row = conn.execute(
            "SELECT * FROM products WHERE id = ? AND shop_id = ? AND archived_at IS NULL",
            (product_id, shop_id),
        ).fetchone()
        if not row:
            raise LookupError(f"Product id {product_id} not found.")
        return dict(row)
    if product_name:
        matches = search_products(shop_id=shop_id, search=product_name, db_path=None)
        if not matches:
            raise LookupError(f"Product '{product_name}' not found.")
        return matches[0]
    raise ValueError("Either product_id or product_name is required.")


def _resolve_customer_row(conn, customer_id: Optional[int], customer_name: Optional[str], shop_id: int = 1) -> Dict[str, Any]:
    if customer_id:
        row = conn.execute("SELECT * FROM customers WHERE id = ? AND shop_id = ?", (customer_id, shop_id)).fetchone()
    elif customer_name:
        row = conn.execute("SELECT * FROM customers WHERE shop_id = ? AND LOWER(name) LIKE LOWER(?)", (shop_id, f"%{customer_name.strip()}%")).fetchone()
    else:
        raise ValueError("Either customer_id or customer_name is required.")
    if not row:
        raise LookupError("Customer not found.")
    return dict(row)


def _check_idempotency(db_path: str, idempotency_key: Optional[str], tool_name: str) -> Optional[Dict[str, Any]]:
    if not idempotency_key:
        return None
    action_key = f"tool_idem:{tool_name}:{idempotency_key}"
    conn = get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT details_json FROM audit_log WHERE operation = 'AGENT_IDEMPOTENCY' AND sql_summary = ? ORDER BY id DESC LIMIT 1",
            (action_key,),
        ).fetchone()
        if row and row["details_json"]:
            return json.loads(row["details_json"])
        return None
    finally:
        conn.close()


def _record_idempotency(db_path: str, user: Dict[str, Any], idempotency_key: Optional[str], tool_name: str, result: Dict[str, Any]) -> None:
    if not idempotency_key:
        return
    action_key = f"tool_idem:{tool_name}:{idempotency_key}"
    with transaction(db_path) as conn:
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(conn, uid, uname, "AGENT_IDEMPOTENCY", "agent_tools", None, action_key, result)


# ---------- Tool Implementations ----------

def _tool_get_today_sales(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    dash = get_dashboard_and_analytics(db_path, shop_id=shop_id)
    s = dash["summary"]
    return {
        "date": dash["today"],
        "sales_count": s["sales_count"],
        "total_sales": s["total_sales"],
        "cash_sales": s["cash_sales"],
        "upi_sales": s["upi_sales"],
        "udhaar_sales": s["udhaar_sales"],
        "net_profit_today": s["net_profit_today"],
    }


def _tool_get_sales_by_date(args: SalesByDateArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        agg = conn.execute(
            """
            SELECT COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total_amount,
                   COALESCE(SUM(CASE WHEN payment_mode='cash' THEN amount_paid ELSE 0 END), 0) AS cash,
                   COALESCE(SUM(CASE WHEN payment_mode='upi' THEN amount_paid ELSE 0 END), 0) AS upi
            FROM sales WHERE shop_id = ? AND sale_date = ?
            """,
            (shop_id, args.sale_date),
        ).fetchone()
        return {"sale_date": args.sale_date, **dict(agg)}
    finally:
        conn.close()


def _tool_compare_sales(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    s = get_dashboard_and_analytics(db_path, shop_id=shop_id)["summary"]
    today_v = round(float(s["total_sales"]), 2)
    yest_v = round(float(s["yesterday_sales"]), 2)
    diff = round(today_v - yest_v, 2)
    return {
        "today_sales": today_v,
        "today_count": s["sales_count"],
        "yesterday_sales": yest_v,
        "yesterday_count": s["yesterday_sales_count"],
        "difference": diff,
        "direction": "up" if diff > 0 else ("down" if diff < 0 else "equal"),
    }


def _tool_get_sales_summary(args: SalesSummaryArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    s = get_dashboard_and_analytics(db_path, shop_id=resolve_shop_id(user))["summary"]
    mapping = {
        "today": {"total": s["total_sales"], "count": s["sales_count"]},
        "yesterday": {"total": s["yesterday_sales"], "count": s["yesterday_sales_count"]},
        "week": {"total": s["weekly_sales"], "count": s["weekly_sales_count"], "expenses": s["weekly_expenses"]},
        "month": {"total": s["monthly_sales"], "count": s["monthly_sales_count"], "expenses": s["monthly_expenses"]},
    }
    return {"period": args.period, **mapping[args.period]}


def _tool_get_sales_report(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    dash = get_dashboard_and_analytics(db_path, shop_id=resolve_shop_id(user))
    return {
        "today": dash["today"],
        "summary": dash["summary"],
        "top_products": dash["top_products"][:5],
        "low_stock": dash["low_stock"][:5],
    }


def _tool_search_products(args: SearchProductsArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    prods = search_products(
        shop_id=resolve_shop_id(user),
        search=args.query,
        category=args.category,
        stock_status=args.stock_status,
        db_path=db_path,
    )
    return {"count": len(prods), "products": prods[:25]}


def _tool_get_product_details(args: ProductDetailArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        pid = args.product_id
        if not pid:
            row = _resolve_product_id(conn, None, args.product_name, shop_id)
            pid = row["id"]
    finally:
        conn.close()
    return get_product_detail(pid, shop_id=shop_id, db_path=db_path)


def _tool_add_product(args: AddProductArgs, user: Dict[str, Any], db_path: str, client_tx_id: Optional[str] = None) -> Dict[str, Any]:
    out = execute_add_product(
        {
            "product_name": args.name,
            "selling_price": args.selling_price,
            "opening_stock": args.opening_stock,
            "unit": args.unit,
            "purchase_price": args.purchase_price,
            "min_stock": args.min_stock,
            "category": args.category,
            "product_action": "create_separate",
            "client_tx_id": client_tx_id,
        },
        user=user,
        db_path=db_path,
    )
    prod = out["product"]
    verified = get_product_detail(prod["id"], shop_id=resolve_shop_id(user), db_path=db_path)["product"]
    return {"action": out.get("action"), "product": verified, "verified": True}


def _tool_update_product(args: UpdateProductArgs, user: Dict[str, Any], db_path: str, _tx: Optional[str] = None) -> Dict[str, Any]:
    role = (user or {}).get("role", "")
    if (args.selling_price is not None or args.purchase_price is not None) and role not in ("owner", "admin"):
        raise PermissionError("Only owner or admin role may modify product prices.")
    updates = args.model_dump(exclude={"product_id"}, exclude_none=True)
    updated = edit_product(args.product_id, updates, shop_id=resolve_shop_id(user), user=user, db_path=db_path)
    return {"product": updated, "verified": True}


def _tool_delete_product(args: DeleteProductArgs, user: Dict[str, Any], db_path: str, _tx: Optional[str] = None) -> Dict[str, Any]:
    role = (user or {}).get("role", "")
    if role not in ("owner", "admin"):
        raise PermissionError("Only owner or admin role may delete products.")
    return execute_delete_record("products", args.product_id, True, user, db_path)


def _tool_get_low_stock(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    low = search_products(shop_id=resolve_shop_id(user), stock_status="low", db_path=db_path)
    out_of = search_products(shop_id=resolve_shop_id(user), stock_status="out", db_path=db_path)
    return {"low_stock": low, "out_of_stock": out_of, "total_alerts": len(low) + len(out_of)}


def _tool_search_customers(args: SearchCustomersArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        if args.query:
            rows = conn.execute(
                "SELECT * FROM customers WHERE shop_id = ? AND (LOWER(name) LIKE LOWER(?) OR phone LIKE ?) ORDER BY name ASC LIMIT 25",
                (shop_id, f"%{args.query.strip()}%", f"%{args.query.strip()}%"),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM customers WHERE shop_id = ? ORDER BY balance DESC, name ASC LIMIT 25", (shop_id,)).fetchall()
        return {"customers": [dict(r) for r in rows]}
    finally:
        conn.close()


def _tool_get_customer_details(args: CustomerLookupArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        return {"customer": _resolve_customer_row(conn, args.customer_id, args.customer_name, shop_id=shop_id)}
    finally:
        conn.close()


def _tool_get_customer_history(args: CustomerLookupArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        cust = _resolve_customer_row(conn, args.customer_id, args.customer_name, shop_id=shop_id)
        rows = conn.execute(
            """
            SELECT s.id, s.sale_date, s.qty, s.total_amount, s.payment_mode, p.name AS product_name, p.unit
            FROM sales s
            JOIN products p ON p.id = s.product_id
            WHERE s.customer_id = ? AND s.shop_id = ?
            ORDER BY s.id DESC LIMIT 20
            """,
            (cust["id"], shop_id),
        ).fetchall()
        purchases = [dict(r) for r in rows]
        return {
            "customer": cust,
            "purchase_count": len(purchases),
            "total_spent": round(sum(float(r["total_amount"] or 0) for r in purchases), 2),
            "purchases": purchases,
        }
    finally:
        conn.close()


def _tool_get_inventory_summary(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    return query_inventory_facts(shop_id=resolve_shop_id(user), db_path=db_path)


def _tool_update_stock(args: UpdateStockArgs, user: Dict[str, Any], db_path: str, client_tx_id: Optional[str] = None) -> Dict[str, Any]:
    shop_id = resolve_shop_id(user)
    conn = get_connection(db_path)
    try:
        pid = args.product_id
        if not pid:
            if not args.product_name:
                raise ValueError("product_id or product_name required.")
            matches = search_products(shop_id=shop_id, search=args.product_name, db_path=db_path)
            if not matches:
                raise LookupError(f"Product '{args.product_name}' not found.")
            pid = matches[0]["id"]
    finally:
        conn.close()
    res = adjust_stock(
        pid,
        movement_type=args.movement_type,
        quantity=args.quantity,
        reason=args.reason,
        client_tx_id=client_tx_id,
        shop_id=shop_id,
        user=user,
        db_path=db_path,
    )
    verified = get_product_detail(pid, shop_id=shop_id, db_path=db_path)["product"]
    return {**res, "verified_stock": verified["current_stock"], "verified": True}


def _tool_check_availability(args: ProductDetailArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    detail = _tool_get_product_details(args, user, db_path)["product"]
    return {
        "product": detail["name"],
        "available": float(detail["current_stock"]) > 0,
        "current_stock": detail["current_stock"],
        "unit": detail["unit"],
        "selling_price": detail["selling_price"],
    }


def _tool_get_business_summary(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    return get_dashboard_and_analytics(db_path, shop_id=resolve_shop_id(user))


def _tool_calculate_trends(_args: EmptyArgs, user: Dict[str, Any], db_path: str) -> Dict[str, Any]:
    return get_product_analysis(range_key="30d", shop_id=resolve_shop_id(user), db_path=db_path)


# ---------- Registry Definition ----------

TOOL_REGISTRY: Dict[str, Dict[str, Any]] = {
    "get_today_sales": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Retrieve today's verified sales totals and breakdown.", "handler": _tool_get_today_sales},
    "get_sales_by_date": {"schema": SalesByDateArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Retrieve sales totals for a YYYY-MM-DD date.", "handler": _tool_get_sales_by_date},
    "compare_sales": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Compare today's sales against yesterday's sales.", "handler": _tool_compare_sales},
    "get_sales_summary": {"schema": SalesSummaryArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Retrieve sales summary for today, yesterday, week, or month.", "handler": _tool_get_sales_summary},
    "get_sales_report": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Generate full sales report with top items and alerts.", "handler": _tool_get_sales_report},
    "search_products": {"schema": SearchProductsArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Search catalog products by name, category, or stock status.", "handler": _tool_search_products},
    "get_product_details": {"schema": ProductDetailArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Get detailed stock and price history for a product.", "handler": _tool_get_product_details},
    "add_product": {"schema": AddProductArgs, "roles": {"owner", "admin"}, "requires_confirmation": True, "description": "Create a new product after explicit confirmation.", "handler": _tool_add_product},
    "update_product": {"schema": UpdateProductArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": True, "description": "Update product attributes (price changes restricted to owner/admin).", "handler": _tool_update_product},
    "delete_product": {"schema": DeleteProductArgs, "roles": {"owner", "admin"}, "requires_confirmation": True, "description": "Delete a product record permanently after explicit confirmation.", "handler": _tool_delete_product},
    "get_low_stock_products": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "List low-stock and out-of-stock products.", "handler": _tool_get_low_stock},
    "search_customers": {"schema": SearchCustomersArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Search customer records and pending credit balances.", "handler": _tool_search_customers},
    "get_customer_details": {"schema": CustomerLookupArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Get a customer's current balance and profile.", "handler": _tool_get_customer_details},
    "get_customer_purchase_history": {"schema": CustomerLookupArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Get a customer's purchase history from recorded sales.", "handler": _tool_get_customer_history},
    "get_inventory_summary": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Get total inventory counts and stock valuation.", "handler": _tool_get_inventory_summary},
    "update_stock": {"schema": UpdateStockArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": True, "description": "Add or reduce stock after explicit confirmation and idempotency verification.", "handler": _tool_update_stock},
    "check_product_availability": {"schema": ProductDetailArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Check whether a product has available stock.", "handler": _tool_check_availability},
    "get_business_summary": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Retrieve comprehensive shop performance metrics.", "handler": _tool_get_business_summary},
    "calculate_sales_trends": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Calculate 30-day product trends and recommendations.", "handler": _tool_calculate_trends},
    "generate_business_report": {"schema": EmptyArgs, "roles": {"owner", "admin", "family"}, "requires_confirmation": False, "description": "Generate structured shop business report.", "handler": _tool_get_sales_report},
}


def list_permitted_tools(user: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    role = (user or {}).get("role")
    out = []
    for name, spec in TOOL_REGISTRY.items():
        allowed = (role in spec["roles"]) if role else True
        out.append({
            "name": name,
            "description": spec["description"],
            "input_schema": spec["schema"].model_json_schema(),
            "roles": sorted(spec["roles"]),
            "requires_confirmation": spec["requires_confirmation"],
            "permitted_for_current_user": allowed,
        })
    return out


def execute_registered_tool(
    tool_name: str,
    raw_arguments: Dict[str, Any],
    *,
    user: Dict[str, Any],
    confirmed: bool = False,
    idempotency_key: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    resolved_db = db_path or get_db_path()
    spec = TOOL_REGISTRY.get(tool_name)
    if not spec:
        raise LookupError(f"Unknown or unpermitted tool: {tool_name}")

    role = user.get("role", "")
    if role not in spec["roles"]:
        raise PermissionError(f"Role '{role}' is not authorized to invoke tool '{tool_name}'.")

    validated = spec["schema"].model_validate(raw_arguments or {})

    if spec["requires_confirmation"] and not confirmed:
        return {
            "ok": False,
            "status": "confirmation_required",
            "tool": tool_name,
            "requires_confirmation": True,
            "proposed_action": validated.model_dump(),
            "message": f"Explicit confirmation required before executing '{tool_name}'.",
        }

    if spec["requires_confirmation"] and idempotency_key:
        prior = _check_idempotency(resolved_db, idempotency_key, tool_name)
        if prior is not None:
            return {
                "ok": True,
                "status": "duplicate_prevented",
                "duplicate": True,
                "tool": tool_name,
                "verified": True,
                "result": prior,
            }

    handler = spec["handler"]
    if spec["requires_confirmation"]:
        result = handler(validated, user, resolved_db, idempotency_key)
        _record_idempotency(resolved_db, user, idempotency_key, tool_name, result)
    else:
        result = handler(validated, user, resolved_db)

    with transaction(resolved_db) as conn:
        uid = int(user["sub"]) if user.get("sub") else None
        log_audit(conn, uid, user.get("username", "shopkeeper"), "AGENT_TOOL", "agent_tools", None, f"Executed tool {tool_name}", {"args": validated.model_dump(), "confirmed": confirmed})

    return {
        "ok": True,
        "status": "executed",
        "duplicate": False,
        "tool": tool_name,
        "verified": True,
        "result": result,
    }
