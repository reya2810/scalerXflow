"""
Integer-Paise & Decimal Billing Calculation Engine for Dukaan Dost.
Avoids floating-point rounding errors by performing all financial arithmetic in integer paise
(1 INR = 100 paise) backed by Decimal(ROUND_HALF_UP). Never invents product prices.
"""
from __future__ import annotations

import json
import sqlite3
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional


def to_paise(val: Any) -> int:
    if val is None or val == "":
        return 0
    dec = Decimal(str(val))
    return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def from_paise(paise: int) -> float:
    return float((Decimal(paise) / Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def dec_qty(val: Any) -> Decimal:
    if val is None or val == "":
        return Decimal("1")
    q = Decimal(str(val))
    return q if q > 0 else Decimal("1")


def find_matching_products(conn: sqlite3.Connection, query: str, shop_id: int = 1) -> List[Dict[str, Any]]:
    q = (query or "").strip().lower()
    if not q:
        return []
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM products WHERE shop_id = ? AND archived_at IS NULL ORDER BY id ASC",
            (shop_id,),
        ).fetchall()
    ]

    import re
    exact: List[Dict[str, Any]] = []
    partial: List[Dict[str, Any]] = []
    q_pat = r"(?<![a-z0-9])" + re.escape(q) + r"(?:s|es)?(?![a-z0-9])"
    for r in rows:
        name_l = r["name"].lower()
        aliases = [a.lower() for a in json.loads(r.get("aliases_json") or "[]")]
        if name_l == q or q in aliases:
            exact.append(r)
        elif re.search(q_pat, name_l) or any(re.search(q_pat, a) or re.search(r"(?<![a-z0-9])" + re.escape(a) + r"(?:s|es)?(?![a-z0-9])", q) for a in aliases):
            partial.append(r)
    # If exact matched only via a generic alias (like "oil") while multiple products also contain that word in their name, return all partial matches for disambiguation!
    if len(exact) == 1 and len(partial) >= 1:
        combined = exact + [p for p in partial if p["id"] != exact[0]["id"]]
        if len(combined) > 1 and q != exact[0]["name"].lower():
            return combined
    return exact if exact else partial


def calculate_line_item(
    conn: sqlite3.Connection,
    product_query: str,
    qty: Any,
    explicit_total: Optional[Any] = None,
    explicit_unit_price: Optional[Any] = None,
    discount_amount: Any = 0,
    tax_percent: Any = 0,
    shop_id: int = 1,
) -> Dict[str, Any]:
    q_dec = dec_qty(qty)
    matches = find_matching_products(conn, product_query, shop_id=shop_id)

    if len(matches) > 1:
        return {
            "status": "ambiguous_product",
            "query": product_query,
            "candidates": [
                {"id": m["id"], "name": m["name"], "selling_price": m["selling_price"], "unit": m["unit"]}
                for m in matches
            ],
        }

    if len(matches) == 0:
        if explicit_unit_price is not None and to_paise(explicit_unit_price) > 0:
            unit_p = to_paise(explicit_unit_price)
            sub_p = int((Decimal(unit_p) * q_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        elif explicit_total is not None and to_paise(explicit_total) > 0:
            sub_p = to_paise(explicit_total)
            unit_p = int((Decimal(sub_p) / q_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        else:
            return {"status": "missing_product", "query": product_query}
        prod_name = product_query.title()
        prod_id = None
        unit = "packet"
        prod_tax = Decimal(str(tax_percent or 0))
    else:
        prod = matches[0]
        prod_name = prod["name"]
        prod_id = prod["id"]
        unit = prod["unit"]
        prod_tax = Decimal(str(tax_percent if tax_percent not in (None, "", 0) else (prod.get("tax_rate") or 0)))
        db_p = to_paise(prod["selling_price"])

        if explicit_unit_price is not None and to_paise(explicit_unit_price) > 0:
            unit_p = to_paise(explicit_unit_price)
            sub_p = int((Decimal(unit_p) * q_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        elif explicit_total is not None and to_paise(explicit_total) > 0:
            sub_p = to_paise(explicit_total)
            unit_p = int((Decimal(sub_p) / q_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        elif db_p > 0:
            unit_p = db_p
            sub_p = int((Decimal(unit_p) * q_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        else:
            return {"status": "missing_price", "product": prod_name, "product_id": prod_id}

    disc_p = min(sub_p, max(0, to_paise(discount_amount)))
    taxable_p = sub_p - disc_p
    tax_p = int((Decimal(taxable_p) * prod_tax / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    total_p = taxable_p + tax_p

    return {
        "status": "ok",
        "product": prod_name,
        "product_id": prod_id,
        "unit": unit,
        "quantity": float(q_dec),
        "unit_price": from_paise(unit_p),
        "unit_price_paise": unit_p,
        "subtotal": from_paise(sub_p),
        "subtotal_paise": sub_p,
        "discount": from_paise(disc_p),
        "tax_amount": from_paise(tax_p),
        "tax_paise": tax_p,
        "total_price": from_paise(total_p),
        "total_paise": total_p,
    }


def calculate_bill(
    conn: sqlite3.Connection,
    raw_items: List[Dict[str, Any]],
    discount_amount: Any = 0,
    tax_percent: Any = 0,
    payment_mode: Optional[str] = None,
    amount_paid: Optional[Any] = None,
    cash_paid: Any = 0,
    upi_paid: Any = 0,
) -> Dict[str, Any]:
    """
    Full integer-paise billing calculator for unlimited products:
    Subtotal = Sum(Product Totals)
    Grand Total = Subtotal - Discount + Tax
    Remaining Balance = Grand Total - Amount Paid
    """
    calculated: List[Dict[str, Any]] = []
    subtotal_p = 0
    item_tax_p = 0

    for entry in raw_items:
        res = calculate_line_item(
            conn,
            product_query=entry.get("product") or entry.get("item") or "",
            qty=entry.get("quantity") or entry.get("qty") or 1,
            explicit_total=entry.get("total_price") if entry.get("override_price") else None,
            explicit_unit_price=entry.get("unit_price") if entry.get("override_price") else None,
            tax_percent=0,  # bill-level tax applied below unless per-product tax configured
        )
        if res["status"] != "ok":
            return res
        calculated.append(res)
        subtotal_p += res["subtotal_paise"]
        item_tax_p += res["tax_paise"]

    disc_p = min(subtotal_p, max(0, to_paise(discount_amount)))
    taxable_p = max(0, subtotal_p - disc_p)
    bill_tax_p = int((Decimal(taxable_p) * Decimal(str(tax_percent or 0)) / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    total_tax_p = bill_tax_p if bill_tax_p > 0 else item_tax_p
    grand_p = taxable_p + total_tax_p

    # Payment & split calculation
    mode = (payment_mode or "").lower() or None
    cash_p = max(0, to_paise(cash_paid))
    upi_p = max(0, to_paise(upi_paid))

    if mode == "split":
        paid_p = min(grand_p, cash_p + upi_p)
    elif mode == "partial" and amount_paid is not None and amount_paid != "":
        paid_p = min(grand_p, max(0, to_paise(amount_paid)))
        cash_p = paid_p
        upi_p = 0
    elif mode in ("cash", "paid"):
        paid_p = grand_p
        cash_p = grand_p
        upi_p = 0
    elif mode == "upi":
        paid_p = grand_p
        upi_p = grand_p
        cash_p = 0
    elif mode in ("udhaar", "credit"):
        paid_p = 0
        cash_p = 0
        upi_p = 0
    elif amount_paid is not None and amount_paid != "":
        paid_p = min(grand_p, max(0, to_paise(amount_paid)))
    else:
        paid_p = 0

    remaining_p = max(0, grand_p - paid_p)

    return {
        "status": "ok",
        "items": calculated,
        "subtotal": from_paise(subtotal_p),
        "discount": from_paise(disc_p),
        "tax_percent": float(Decimal(str(tax_percent or 0))),
        "tax_amount": from_paise(total_tax_p),
        "grand_total": from_paise(grand_p),
        "total_price": from_paise(grand_p),
        "amount_paid": from_paise(paid_p),
        "cash_paid": from_paise(cash_p),
        "upi_paid": from_paise(upi_p),
        "remaining_balance": from_paise(remaining_p),
        "payment_mode": mode,
    }


# Keep backward compatibility alias
calculate_multi_order = calculate_bill
