"""
Advanced Product Management, Categories, Stock Movements, Bulk CSV/Excel Import,
Low-Stock/Expiry Alerts, and Product Performance Analysis Service for Dukaan Dost.
"""
from __future__ import annotations

import csv
import io
import json
import os
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

import httpx

from .db import (
    find_or_create_supplier,
    get_connection,
    get_db_path,
    log_audit,
    record_price_change,
    record_stock_movement,
    transaction,
    utc_now_iso,
)
from .gemini_adapter import GEMINI_ENDPOINT, GEMINI_MODEL, _get_api_key
from .i18n import get_pack

VALID_UNITS = {"piece", "packet", "kg", "gram", "litre", "bottle", "box", "dozen", "unit", "bag"}

SAMPLE_CSV_TEMPLATE = (
    "product_name,brand,category,description,purchase_price,selling_price,stock_quantity,unit,minimum_stock,barcode,supplier_name,expiry_date\n"
    "Marie Gold Biscuit,Britannia,Biscuits,Crispy tea biscuit,8,10,40,packet,10,8901063010017,Metro Distributors,2027-06-30\n"
    "Tata Tea Gold 250g,Tata,Tea and Coffee,Premium Assam tea,110,130,15,packet,5,8901058842102,Sharma Wholesale,2027-09-15\n"
    "Amul Taaza 500ml,Amul,Dairy Products,Toned milk pouch,26,30,25,packet,8,8901262010023,Mother Dairy Booth,\n"
)


def _money(val: Decimal) -> float:
    return float(val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


# ---------- Categories ----------

def list_categories(shop_id: int = 1, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        rows = conn.execute(
            """
            SELECT c.*,
                   (SELECT COUNT(*) FROM products p WHERE p.shop_id = c.shop_id AND p.archived_at IS NULL AND (p.category_id = c.id OR LOWER(p.category) = LOWER(c.name))) AS product_count
            FROM categories c
            WHERE c.shop_id = ?
            ORDER BY c.name ASC
            """,
            (shop_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def create_category(name: str, shop_id: int = 1, user: Optional[Dict[str, Any]] = None, db_path: Optional[str] = None) -> Dict[str, Any]:
    clean = " ".join(name.strip().split())
    if not clean:
        raise ValueError("Category name is required.")
    with transaction(db_path) as conn:
        existing = conn.execute("SELECT * FROM categories WHERE shop_id=? AND LOWER(name)=LOWER(?)", (shop_id, clean)).fetchone()
        if existing:
            return dict(existing)
        now = utc_now_iso()
        cur = conn.execute("INSERT INTO categories (shop_id, name, created_at) VALUES (?, ?, ?)", (shop_id, clean, now))
        cat = dict(conn.execute("SELECT * FROM categories WHERE id=?", (cur.lastrowid,)).fetchone())
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(conn, int(user["sub"]) if user and user.get("sub") else None, uname, "INSERT", "categories", cat["id"], f"Created category {clean}", cat)
        return cat


def rename_category(cat_id: int, new_name: str, shop_id: int = 1, user: Optional[Dict[str, Any]] = None, db_path: Optional[str] = None) -> Dict[str, Any]:
    clean = " ".join(new_name.strip().split())
    if not clean:
        raise ValueError("New category name is required.")
    with transaction(db_path) as conn:
        old = conn.execute("SELECT * FROM categories WHERE id=? AND shop_id=?", (cat_id, shop_id)).fetchone()
        if not old:
            raise LookupError("Category not found.")
        old_name = old["name"]
        conn.execute("UPDATE categories SET name=? WHERE id=?", (clean, cat_id))
        conn.execute("UPDATE products SET category=? WHERE shop_id=? AND (category_id=? OR LOWER(category)=LOWER(?))", (clean, shop_id, cat_id, old_name))
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(conn, int(user["sub"]) if user and user.get("sub") else None, uname, "UPDATE", "categories", cat_id, f"Renamed category {old_name} -> {clean}", {"old": old_name, "new": clean})
        return dict(conn.execute("SELECT * FROM categories WHERE id=?", (cat_id,)).fetchone())


# ---------- Search, Details, Edit, Adjust Stock, Archive/Delete ----------

def search_products(
    shop_id: int = 1,
    search: Optional[str] = None,
    category: Optional[str] = None,
    stock_status: Optional[str] = None,
    include_archived: bool = False,
    db_path: Optional[str] = None,
) -> List[Dict[str, Any]]:
    conn = get_connection(db_path)
    try:
        where = ["p.shop_id = ?"]
        params: List[Any] = [shop_id]
        if not include_archived:
            where.append("p.archived_at IS NULL")
        if search:
            q = f"%{search.strip().lower()}%"
            where.append("(LOWER(p.name) LIKE ? OR LOWER(p.brand) LIKE ? OR LOWER(p.category) LIKE ? OR LOWER(p.barcode) LIKE ? OR LOWER(p.aliases_json) LIKE ?)")
            params.extend([q, q, q, q, q])
        if category and category != "all":
            where.append("LOWER(p.category) = LOWER(?)")
            params.append(category.strip())
        if stock_status == "low":
            where.append("p.current_stock > 0 AND p.current_stock <= p.min_stock")
        elif stock_status == "out":
            where.append("p.current_stock <= 0")
        elif stock_status == "healthy":
            where.append("p.current_stock > p.min_stock")
        elif stock_status == "expiring":
            soon = (date.today() + timedelta(days=30)).isoformat()
            where.append("p.expiry_date != '' AND p.expiry_date <= ?")
            params.append(soon)

        sql = f"""
            SELECT p.*, s.name AS supplier_name
            FROM products p
            LEFT JOIN suppliers s ON s.id = p.supplier_id
            WHERE {' AND '.join(where)}
            ORDER BY (p.current_stock - p.min_stock) ASC, p.name ASC
        """
        return [dict(r) for r in conn.execute(sql, params).fetchall()]
    finally:
        conn.close()


def get_product_detail(product_id: int, shop_id: int = 1, db_path: Optional[str] = None) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        prod = conn.execute(
            """
            SELECT p.*, s.name AS supplier_name
            FROM products p
            LEFT JOIN suppliers s ON s.id = p.supplier_id
            WHERE p.id = ? AND p.shop_id = ?
            """,
            (product_id, shop_id),
        ).fetchone()
        if not prod:
            raise LookupError("Product not found.")
        movements = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 40",
                (product_id,),
            ).fetchall()
        ]
        prices = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM price_history WHERE product_id = ? ORDER BY id DESC LIMIT 20",
                (product_id,),
            ).fetchall()
        ]
        return {"product": dict(prod), "stock_movements": movements, "price_history": prices}
    finally:
        conn.close()


def edit_product(product_id: int, payload: Dict[str, Any], shop_id: int = 1, user: Optional[Dict[str, Any]] = None, db_path: Optional[str] = None) -> Dict[str, Any]:
    with transaction(db_path) as conn:
        row = conn.execute("SELECT * FROM products WHERE id=? AND shop_id=?", (product_id, shop_id)).fetchone()
        if not row:
            raise LookupError("Product not found.")
        ex = dict(row)
        now = utc_now_iso()
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        uid = int(user["sub"]) if user and user.get("sub") else None

        name = str(payload.get("name") or ex["name"]).strip()
        brand = str(payload.get("brand") if payload.get("brand") is not None else ex["brand"]).strip()
        category = str(payload.get("category") or ex["category"]).strip()
        description = str(payload.get("description") if payload.get("description") is not None else ex["description"]).strip()
        unit = str(payload.get("unit") or ex["unit"]).strip()
        purch = float(payload.get("purchase_price") if payload.get("purchase_price") is not None else ex["purchase_price"])
        sell = float(payload.get("selling_price") if payload.get("selling_price") is not None else ex["selling_price"])
        min_s = float(payload.get("min_stock") if payload.get("min_stock") is not None else ex["min_stock"])
        barcode = str(payload.get("barcode") if payload.get("barcode") is not None else ex["barcode"]).strip()
        expiry = str(payload.get("expiry_date") if payload.get("expiry_date") is not None else ex["expiry_date"]).strip()
        sup_name = str(payload.get("supplier_name") or "").strip()

        if purch < 0 or sell < 0 or min_s < 0:
            raise ValueError("Prices and minimum stock cannot be negative.")

        cat_row = conn.execute("SELECT id FROM categories WHERE shop_id=? AND LOWER(name)=LOWER(?)", (shop_id, category)).fetchone()
        cat_id = cat_row["id"] if cat_row else conn.execute("INSERT INTO categories (shop_id, name, created_at) VALUES (?, ?, ?)", (shop_id, category, now)).lastrowid
        sup_id = find_or_create_supplier(conn, sup_name)["id"] if sup_name else ex["supplier_id"]

        conn.execute(
            """
            UPDATE products
            SET name=?, brand=?, category=?, category_id=?, description=?, unit=?, purchase_price=?, selling_price=?,
                min_stock=?, barcode=?, expiry_date=?, supplier_id=?, updated_at=?
            WHERE id=?
            """,
            (name, brand, category, cat_id, description, unit, purch, sell, min_s, barcode, expiry, sup_id, now, product_id),
        )
        record_price_change(conn, product_id, float(ex["purchase_price"]), purch, float(ex["selling_price"]), sell, uname)
        updated = dict(conn.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone())
        log_audit(conn, uid, uname, "UPDATE", "products", product_id, f"Edited product {name} (sell ₹{sell}, buy ₹{purch})", payload)
        return updated


def adjust_stock(
    product_id: int,
    movement_type: str,
    quantity: float,
    reason: str = "",
    client_tx_id: Optional[str] = None,
    shop_id: int = 1,
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    if movement_type not in ("add", "reduce"):
        raise ValueError("Movement type must be 'add' or 'reduce'.")
    if quantity <= 0:
        raise ValueError("Quantity must be positive.")

    with transaction(db_path) as conn:
        if client_tx_id:
            dup = conn.execute("SELECT * FROM stock_movements WHERE transaction_id = ?", (client_tx_id,)).fetchone()
            if dup:
                prod = dict(conn.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone())
                return {"duplicate": True, "product": prod}

        row = conn.execute("SELECT * FROM products WHERE id=? AND shop_id=? AND archived_at IS NULL", (product_id, shop_id)).fetchone()
        if not row:
            raise LookupError("Product not found.")
        ex = dict(row)
        prev = float(ex["current_stock"])
        new_s = round(prev + quantity, 2) if movement_type == "add" else round(max(0.0, prev - quantity), 2)
        if movement_type == "reduce" and not reason.strip():
            raise ValueError("A reason is required when reducing stock.")

        now = utc_now_iso()
        conn.execute("UPDATE products SET current_stock=?, updated_at=? WHERE id=?", (new_s, now, product_id))
        record_stock_movement(conn, product_id, movement_type, quantity, prev, new_s, reason.strip() or "Stock adjustment", client_tx_id, shop_id)
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        uid = int(user["sub"]) if user and user.get("sub") else None
        log_audit(conn, uid, uname, "UPDATE", "products", product_id, f"Stock {movement_type} {quantity} on {ex['name']} ({prev} -> {new_s}): {reason}", {"movement": movement_type, "qty": quantity})
        return {"duplicate": False, "product": dict(conn.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()), "previous_stock": prev, "new_stock": new_s}


def archive_or_delete_product(
    product_id: int,
    confirmed: bool,
    shop_id: int = 1,
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    if not confirmed:
        raise ValueError("Confirmation is required to archive or delete a product.")
    with transaction(db_path) as conn:
        row = conn.execute("SELECT * FROM products WHERE id=? AND shop_id=?", (product_id, shop_id)).fetchone()
        if not row:
            raise LookupError("Product not found.")
        linked = conn.execute(
            "SELECT COUNT(*) FROM sales WHERE product_id = ? UNION ALL SELECT COUNT(*) FROM sale_items WHERE product_id = ?",
            (product_id, product_id),
        ).fetchall()
        has_sales = sum(r[0] for r in linked) > 0
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        uid = int(user["sub"]) if user and user.get("sub") else None
        now = utc_now_iso()

        if has_sales:
            conn.execute("UPDATE products SET archived_at=?, updated_at=? WHERE id=?", (now, now, product_id))
            log_audit(conn, uid, uname, "UPDATE", "products", product_id, f"Archived product {row['name']} (linked to existing sales)", {})
            return {"action": "archived", "product_id": product_id, "name": row["name"]}

        conn.execute("DELETE FROM products WHERE id=?", (product_id,))
        log_audit(conn, uid, uname, "DELETE", "products", product_id, f"Deleted product {row['name']} (no linked sales)", dict(row))
        return {"action": "deleted", "product_id": product_id, "name": row["name"]}


# ---------- Bulk Import (CSV / Excel-compatible) ----------

def parse_csv_rows(csv_text: str) -> List[Dict[str, Any]]:
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    return [dict(r) for r in reader]


def validate_bulk_rows(rows: List[Dict[str, Any]], shop_id: int = 1, db_path: Optional[str] = None) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        existing_names = {r["name"].strip().lower() for r in conn.execute("SELECT name FROM products WHERE shop_id=? AND archived_at IS NULL", (shop_id,)).fetchall()}
        existing_barcodes = {r["barcode"].strip().lower() for r in conn.execute("SELECT barcode FROM products WHERE shop_id=? AND barcode != '' AND archived_at IS NULL", (shop_id,)).fetchall()}
    finally:
        conn.close()

    seen_names = set()
    seen_barcodes = set()
    valid_rows: List[Dict[str, Any]] = []
    error_rows: List[Dict[str, Any]] = []

    for idx, raw in enumerate(rows, start=1):
        name = str(raw.get("product_name") or raw.get("name") or "").strip()
        brand = str(raw.get("brand") or "").strip()
        category = str(raw.get("category") or "Other Products").strip()
        desc = str(raw.get("description") or "").strip()
        unit = str(raw.get("unit") or "packet").strip().lower()
        barcode = str(raw.get("barcode") or "").strip()
        supplier = str(raw.get("supplier_name") or "").strip()
        expiry = str(raw.get("expiry_date") or "").strip()
        errs: List[str] = []

        if not name:
            errs.append("Missing product_name")
        elif name.lower() in existing_names or name.lower() in seen_names:
            errs.append(f"Duplicate product '{name}'")

        if barcode and (barcode.lower() in existing_barcodes or barcode.lower() in seen_barcodes):
            errs.append(f"Duplicate barcode '{barcode}'")

        if unit not in VALID_UNITS:
            errs.append(f"Invalid unit '{unit}'")

        try:
            purch = float(raw.get("purchase_price") or 0)
            sell = float(raw.get("selling_price") if raw.get("selling_price") not in (None, "") else -1)
            stock = float(raw.get("stock_quantity") if raw.get("stock_quantity") not in (None, "") else 0)
            min_s = float(raw.get("minimum_stock") if raw.get("minimum_stock") not in (None, "") else 5)
            if purch < 0 or sell <= 0 or stock < 0 or min_s < 0:
                errs.append("Selling price must be > 0; purchase price, stock and min stock must be >= 0")
        except ValueError:
            errs.append("Non-numeric price or quantity")
            purch, sell, stock, min_s = 0.0, 0.0, 0.0, 5.0

        if errs:
            error_rows.append({"row": idx, "product_name": name or "(blank)", "errors": errs})
        else:
            seen_names.add(name.lower())
            if barcode:
                seen_barcodes.add(barcode.lower())
            valid_rows.append({
                "row": idx,
                "product_name": name,
                "brand": brand,
                "category": category,
                "description": desc,
                "purchase_price": purch,
                "selling_price": sell,
                "stock_quantity": stock,
                "unit": unit,
                "minimum_stock": min_s,
                "barcode": barcode,
                "supplier_name": supplier,
                "expiry_date": expiry,
            })

    return {"valid_count": len(valid_rows), "error_count": len(error_rows), "valid_rows": valid_rows, "error_rows": error_rows}


def commit_bulk_rows(rows: List[Dict[str, Any]], confirmed: bool, shop_id: int = 1, user: Optional[Dict[str, Any]] = None, db_path: Optional[str] = None) -> Dict[str, Any]:
    if not confirmed:
        raise ValueError("Confirmation is required before importing products.")
    check = validate_bulk_rows(rows, shop_id=shop_id, db_path=db_path)
    if not check["valid_rows"]:
        raise ValueError("No valid rows to import.")

    imported: List[Dict[str, Any]] = []
    now = utc_now_iso()
    uname = user.get("username", "shopkeeper") if user else "shopkeeper"
    uid = int(user["sub"]) if user and user.get("sub") else None

    with transaction(db_path) as conn:
        for r in check["valid_rows"]:
            cat_row = conn.execute("SELECT id, name FROM categories WHERE shop_id=? AND LOWER(name)=LOWER(?)", (shop_id, r["category"])).fetchone()
            cat_id = cat_row["id"] if cat_row else conn.execute("INSERT INTO categories (shop_id, name, created_at) VALUES (?, ?, ?)", (shop_id, r["category"], now)).lastrowid
            sup_id = find_or_create_supplier(conn, r["supplier_name"])["id"] if r["supplier_name"] else None
            aliases = list({r["product_name"].lower(), r["brand"].lower()} - {""})
            cur = conn.execute(
                """
                INSERT INTO products (shop_id, name, brand, category, category_id, description, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, barcode, supplier_id, expiry_date, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (shop_id, r["product_name"], r["brand"], r["category"], cat_id, r["description"], json.dumps(aliases), r["unit"], r["purchase_price"], r["selling_price"], r["stock_quantity"], r["minimum_stock"], r["barcode"], sup_id, r["expiry_date"], now, now),
            )
            pid = cur.lastrowid
            if r["stock_quantity"] > 0:
                record_stock_movement(conn, pid, "initial", r["stock_quantity"], 0.0, r["stock_quantity"], "Bulk import opening stock", None, shop_id)
            imported.append({"id": pid, "name": r["product_name"]})
        log_audit(conn, uid, uname, "INSERT", "products", None, f"Bulk imported {len(imported)} products", {"count": len(imported)})
    return {"imported_count": len(imported), "imported": imported, "skipped_errors": check["error_rows"]}


# ---------- Product Performance Analysis & Grounded Recommendations ----------

def _resolve_date_range(range_key: str, date_from: Optional[str], date_to: Optional[str]) -> tuple[str, str]:
    today = date.today()
    if range_key == "today":
        return today.isoformat(), today.isoformat()
    if range_key == "7d":
        return (today - timedelta(days=6)).isoformat(), today.isoformat()
    if range_key == "30d":
        return (today - timedelta(days=29)).isoformat(), today.isoformat()
    if range_key == "month":
        return today.replace(day=1).isoformat(), today.isoformat()
    if range_key == "custom" and date_from and date_to:
        return date_from, date_to
    return (today - timedelta(days=29)).isoformat(), today.isoformat()


def get_product_analysis(
    range_key: str = "30d",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    lang: str = "en-IN",
    shop_id: int = 1,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    start_d, end_d = _resolve_date_range(range_key, date_from, date_to)
    conn = get_connection(db_path)
    try:
        products = [dict(r) for r in conn.execute("SELECT * FROM products WHERE shop_id=? AND archived_at IS NULL ORDER BY name ASC", (shop_id,)).fetchall()]
        total_products = len(products)
        total_qty = Decimal("0")
        total_purchase_val = Decimal("0")
        total_selling_val = Decimal("0")
        costed_count = 0

        for p in products:
            st = Decimal(str(p["current_stock"]))
            total_qty += st
            if float(p["purchase_price"]) > 0:
                costed_count += 1
                total_purchase_val += st * Decimal(str(p["purchase_price"]))
            total_selling_val += st * Decimal(str(p["selling_price"]))

        # Aggregate sales per product in selected date range (using sale_items when present, else header sales)
        perf_rows = conn.execute(
            """
            SELECT
                p.id AS product_id, p.name, p.brand, p.category, p.unit,
                p.purchase_price, p.selling_price, p.current_stock, p.min_stock, p.expiry_date,
                COALESCE(SUM(s.qty), 0) AS qty_sold,
                COALESCE(SUM(s.total_amount), 0) AS revenue,
                COALESCE(SUM(s.cost_amount), 0) AS cost_total
            FROM products p
            LEFT JOIN sales s ON s.product_id = p.id AND s.sale_date BETWEEN ? AND ?
            WHERE p.shop_id = ? AND p.archived_at IS NULL
            GROUP BY p.id
            ORDER BY revenue DESC, qty_sold DESC
            """,
            (start_d, end_d, shop_id),
        ).fetchall()

        product_performance = []
        cat_map: Dict[str, Dict[str, Any]] = {}
        for r in perf_rows:
            d = dict(r)
            has_cost = float(d["purchase_price"]) > 0
            gross_profit = round(float(d["revenue"]) - float(d["cost_total"]), 2) if (has_cost and float(d["revenue"]) > 0) else (0.0 if float(d["revenue"]) == 0 else None)
            d["gross_profit"] = gross_profit
            product_performance.append(d)

            cat = d["category"] or "Other Products"
            if cat not in cat_map:
                cat_map[cat] = {"category": cat, "product_count": 0, "qty_sold": 0.0, "revenue": 0.0}
            cat_map[cat]["product_count"] += 1
            cat_map[cat]["qty_sold"] = round(cat_map[cat]["qty_sold"] + float(d["qty_sold"]), 2)
            cat_map[cat]["revenue"] = round(cat_map[cat]["revenue"] + float(d["revenue"]), 2)

        sold_only = [p for p in product_performance if float(p["qty_sold"]) > 0]
        best_selling = sorted(sold_only, key=lambda x: (x["qty_sold"], x["revenue"]), reverse=True)[:5]
        highest_revenue = sorted(sold_only, key=lambda x: x["revenue"], reverse=True)[:5]
        slow_moving = sorted(sold_only, key=lambda x: (x["qty_sold"], x["revenue"]))[:5]
        no_sales = [p for p in product_performance if float(p["qty_sold"]) == 0]
        out_of_stock = [p for p in products if float(p["current_stock"]) <= 0]
        low_stock = [p for p in products if 0 < float(p["current_stock"]) <= float(p["min_stock"])]
        category_performance = sorted(cat_map.values(), key=lambda x: x["revenue"], reverse=True)

        summary = {
            "range_key": range_key,
            "date_from": start_d,
            "date_to": end_d,
            "total_products": total_products,
            "total_inventory_qty": float(total_qty),
            "total_purchase_value": _money(total_purchase_val),
            "costed_product_count": costed_count,
            "total_potential_selling_value": _money(total_selling_val),
            "total_period_revenue": round(sum(float(p["revenue"]) for p in product_performance), 2),
            "low_stock_count": len(low_stock),
            "out_of_stock_count": len(out_of_stock),
            "no_sales_count": len(no_sales),
        }

        recommendations = build_recommendations(
            summary=summary,
            best_selling=best_selling,
            low_stock=low_stock,
            out_of_stock=out_of_stock,
            no_sales=no_sales,
            category_performance=category_performance,
            lang=lang,
        )

        return {
            "summary": summary,
            "best_selling": best_selling,
            "highest_revenue": highest_revenue,
            "slow_moving": slow_moving,
            "no_sales_in_period": no_sales,
            "low_stock": low_stock,
            "out_of_stock": out_of_stock,
            "product_performance": product_performance,
            "category_performance": category_performance,
            "recommendations": recommendations,
        }
    finally:
        conn.close()


def build_recommendations(
    summary: Dict[str, Any],
    best_selling: List[Dict[str, Any]],
    low_stock: List[Dict[str, Any]],
    out_of_stock: List[Dict[str, Any]],
    no_sales: List[Dict[str, Any]],
    category_performance: List[Dict[str, Any]],
    lang: str = "en-IN",
) -> List[str]:
    """Generate real data-backed recommendations using Gemini (if configured) or grounded rules."""
    recs: List[str] = []
    if not best_selling:
        recs.append("Insufficient sales data in the selected date range — record more sales to unlock trend recommendations.")
    else:
        recs.append(f"{best_selling[0]['name']} is one of your most frequently sold products ({best_selling[0]['qty_sold']:g} {best_selling[0]['unit']} sold).")
    if category_performance and category_performance[0]["revenue"] > 0:
        recs.append(f"Your {category_performance[0]['category']} category generated the highest revenue (₹{category_performance[0]['revenue']:g}) in this period.")
    if out_of_stock:
        recs.append(f"{len(out_of_stock)} product(s) are completely out of stock: {', '.join(p['name'] for p in out_of_stock[:3])}.")
    if low_stock:
        recs.append(f"{low_stock[0]['name']} stock ({low_stock[0]['current_stock']:g} {low_stock[0]['unit']}) is at or below its minimum alert level ({low_stock[0]['min_stock']:g}).")
    if no_sales:
        recs.append(f"{len(no_sales)} product(s) recorded zero sales during {summary['date_from']} to {summary['date_to']}: {', '.join(p['name'] for p in no_sales[:3])}.")

    api_key = _get_api_key()
    if api_key and lang != "en-IN":
        pack = get_pack(lang)
        prompt = (
            f"Translate these factual shop recommendations strictly into {pack['name']} ({pack['native']}) "
            "keeping all product names and numbers exact. Return JSON array of strings.\n" + json.dumps(recs)
        )
        try:
            url = GEMINI_ENDPOINT.format(model=GEMINI_MODEL)
            with httpx.Client(timeout=5.0) as client:
                r = client.post(url, params={"key": api_key}, json={"contents": [{"role": "user", "parts": [{"text": prompt}]}]})
                if r.status_code == 200:
                    txt = r.json()["candidates"][0]["content"]["parts"][0]["text"]
                    parsed = json.loads(txt)
                    if isinstance(parsed, list) and parsed:
                        return [str(x) for x in parsed]
        except Exception:
            pass
    return recs


# ---------- Low Stock & Expiry Alerts ----------

def get_alerts(shop_id: int = 1, db_path: Optional[str] = None) -> Dict[str, Any]:
    conn = get_connection(db_path)
    try:
        today = date.today()
        soon_str = (today + timedelta(days=30)).isoformat()
        products = [dict(r) for r in conn.execute("SELECT * FROM products WHERE shop_id=? AND archived_at IS NULL ORDER BY current_stock ASC", (shop_id,)).fetchall()]
        reviews = {
            (r["product_id"], r["alert_type"]): r["reviewed_at"]
            for r in conn.execute("SELECT product_id, alert_type, MAX(reviewed_at) AS reviewed_at FROM alert_reviews WHERE shop_id=? GROUP BY product_id, alert_type", (shop_id,)).fetchall()
        }

        alerts: List[Dict[str, Any]] = []
        for p in products:
            if float(p["current_stock"]) <= 0:
                alerts.append({
                    "product_id": p["id"], "product_name": p["name"], "category": p["category"],
                    "alert_type": "out_of_stock", "severity": "high",
                    "message": f"Out of stock (0 {p['unit']} left)",
                    "current_stock": p["current_stock"], "min_stock": p["min_stock"],
                    "reviewed_at": reviews.get((p["id"], "out_of_stock")),
                })
            elif float(p["current_stock"]) <= float(p["min_stock"]):
                alerts.append({
                    "product_id": p["id"], "product_name": p["name"], "category": p["category"],
                    "alert_type": "low_stock", "severity": "medium",
                    "message": f"Low stock ({p['current_stock']:g} {p['unit']} left, min {p['min_stock']:g})",
                    "current_stock": p["current_stock"], "min_stock": p["min_stock"],
                    "reviewed_at": reviews.get((p["id"], "low_stock")),
                })
            if p.get("expiry_date") and p["expiry_date"] <= soon_str:
                expired = p["expiry_date"] < today.isoformat()
                alerts.append({
                    "product_id": p["id"], "product_name": p["name"], "category": p["category"],
                    "alert_type": "expiry", "severity": "high" if expired else "medium",
                    "message": f"{'Expired on' if expired else 'Approaching expiry:'} {p['expiry_date']}",
                    "expiry_date": p["expiry_date"],
                    "reviewed_at": reviews.get((p["id"], "expiry")),
                })
        return {"alerts": alerts, "unreviewed_count": sum(1 for a in alerts if not a["reviewed_at"])}
    finally:
        conn.close()


def review_alert(product_id: int, alert_type: str, note: str = "", shop_id: int = 1, user: Optional[Dict[str, Any]] = None, db_path: Optional[str] = None) -> Dict[str, Any]:
    if alert_type not in ("low_stock", "out_of_stock", "expiry"):
        raise ValueError("Invalid alert type.")
    uname = user.get("username", "shopkeeper") if user else "shopkeeper"
    now = utc_now_iso()
    with transaction(db_path) as conn:
        conn.execute(
            "INSERT INTO alert_reviews (shop_id, product_id, alert_type, reviewed_at, reviewed_by, note) VALUES (?, ?, ?, ?, ?, ?)",
            (shop_id, product_id, alert_type, now, uname, note),
        )
        return {"reviewed": True, "product_id": product_id, "alert_type": alert_type, "reviewed_at": now}


def query_inventory_facts(shop_id: int = 1, db_path: Optional[str] = None) -> Dict[str, Any]:
    """Compute grounded SQL inventory metrics (never approximated by AI)."""
    conn = get_connection(db_path)
    try:
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, name, selling_price, purchase_price, current_stock, min_stock, unit, created_at
                FROM products
                WHERE shop_id = ? AND archived_at IS NULL
                ORDER BY id ASC
                """,
                (shop_id,),
            ).fetchall()
        ]
        out_of_stock = [r for r in rows if float(r["current_stock"]) <= 0]
        low_stock = [r for r in rows if 0 < float(r["current_stock"]) <= float(r["min_stock"])]
        recent = sorted(rows, key=lambda r: int(r["id"]), reverse=True)[:5]
        purch_val = sum(
            (Decimal(str(r["current_stock"])) * Decimal(str(r["purchase_price"])) for r in rows if float(r["current_stock"]) > 0),
            Decimal("0"),
        )
        sell_val = sum(
            (Decimal(str(r["current_stock"])) * Decimal(str(r["selling_price"])) for r in rows if float(r["current_stock"]) > 0),
            Decimal("0"),
        )
        return {
            "total_count": len(rows),
            "products": rows,
            "out_of_stock": out_of_stock,
            "low_stock": low_stock,
            "recent_products": recent,
            "inventory_purchase_value": _money(purch_val),
            "inventory_selling_value": _money(sell_val),
        }
    finally:
        conn.close()
