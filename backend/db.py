"""
Relational SQL Database Layer for Dukaan Dost (SQLite by default, structured with
explicit CREATE, INDEX, SELECT, INSERT, UPDATE, DELETE, ALTER, JOIN, GROUP BY,
ORDER BY, WHERE, DB transactions, and full Audit Logging).
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

from .auth import hash_password

DEFAULT_DB_PATH = os.environ.get(
    "DUKAAN_DB_PATH",
    os.path.join(os.path.dirname(os.path.dirname(__file__)), "dukaan_dost.db"),
)


def get_db_path() -> str:
    return os.environ.get("DUKAAN_DB_PATH") or DEFAULT_DB_PATH


ALLOWED_ALTER_TABLES = {"products", "customers", "suppliers", "expenses", "sales"}
ALLOWED_COLUMN_TYPES = {"TEXT", "INTEGER", "REAL"}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def shop_today() -> date:
    tz_name = os.environ.get("DUKAAN_TIMEZONE", "Asia/Kolkata")
    try:
        return datetime.now(ZoneInfo(tz_name)).date()
    except Exception:
        return date.today()


def resolve_shop_id(user: Optional[Dict[str, Any]] = None) -> int:
    if user and user.get("shop_id"):
        try:
            return int(user["shop_id"])
        except (TypeError, ValueError):
            pass
    return 1


def get_connection(db_path: Optional[str] = None) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path or get_db_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def transaction(db_path: Optional[str] = None):
    conn = get_connection(db_path or get_db_path())
    try:
        conn.execute("BEGIN")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Optional[str] = None) -> None:
    """CREATE tables and indexes, then seed initial realistic kirana shop data if empty."""
    with transaction(db_path or get_db_path()) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                full_name TEXT NOT NULL,
                shop_name TEXT NOT NULL DEFAULT 'Apna Kirana Store',
                role TEXT NOT NULL CHECK(role IN ('owner', 'family', 'admin')),
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS suppliers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                phone TEXT NOT NULL DEFAULT '',
                balance REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                shop_id INTEGER NOT NULL DEFAULT 1,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(shop_id, name)
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                shop_id INTEGER NOT NULL DEFAULT 1,
                name TEXT NOT NULL UNIQUE,
                brand TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'Other Products',
                category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
                description TEXT NOT NULL DEFAULT '',
                aliases_json TEXT NOT NULL DEFAULT '[]',
                unit TEXT NOT NULL DEFAULT 'packet',
                purchase_price REAL NOT NULL DEFAULT 0,
                selling_price REAL NOT NULL DEFAULT 0,
                current_stock REAL NOT NULL DEFAULT 0,
                min_stock REAL NOT NULL DEFAULT 5,
                barcode TEXT NOT NULL DEFAULT '',
                image_data TEXT NOT NULL DEFAULT '',
                tax_rate REAL NOT NULL DEFAULT 0,
                supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
                expiry_date TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL,
                archived_at TEXT DEFAULT NULL
            );

            CREATE TABLE IF NOT EXISTS stock_movements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                shop_id INTEGER NOT NULL DEFAULT 1,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                movement_type TEXT NOT NULL CHECK(movement_type IN ('add', 'reduce', 'sale', 'return', 'initial')),
                quantity REAL NOT NULL,
                previous_stock REAL NOT NULL DEFAULT 0,
                new_stock REAL NOT NULL DEFAULT 0,
                reason TEXT NOT NULL DEFAULT '',
                transaction_id TEXT DEFAULT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS price_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                old_purchase_price REAL NOT NULL DEFAULT 0,
                new_purchase_price REAL NOT NULL DEFAULT 0,
                old_selling_price REAL NOT NULL DEFAULT 0,
                new_selling_price REAL NOT NULL DEFAULT 0,
                changed_by TEXT NOT NULL DEFAULT 'shopkeeper',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alert_reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                shop_id INTEGER NOT NULL DEFAULT 1,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                alert_type TEXT NOT NULL CHECK(alert_type IN ('low_stock', 'out_of_stock', 'expiry')),
                reviewed_at TEXT NOT NULL,
                reviewed_by TEXT NOT NULL DEFAULT 'shopkeeper',
                note TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                phone TEXT NOT NULL DEFAULT '',
                balance REAL NOT NULL DEFAULT 0,
                total_purchases REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sales (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_tx_id TEXT UNIQUE,
                sale_date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                product_id INTEGER NOT NULL REFERENCES products(id),
                customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
                qty REAL NOT NULL CHECK(qty > 0),
                unit_price REAL NOT NULL DEFAULT 0,
                total_amount REAL NOT NULL CHECK(total_amount >= 0),
                cost_amount REAL NOT NULL DEFAULT 0,
                payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'upi', 'udhaar', 'partial', 'split')),
                discount_amount REAL NOT NULL DEFAULT 0,
                tax_amount REAL NOT NULL DEFAULT 0,
                amount_paid REAL NOT NULL DEFAULT 0,
                remaining_udhaar REAL NOT NULL DEFAULT 0,
                cash_paid REAL NOT NULL DEFAULT 0,
                upi_paid REAL NOT NULL DEFAULT 0,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS sale_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id),
                product_name TEXT NOT NULL,
                quantity REAL NOT NULL CHECK(quantity > 0),
                unit_price REAL NOT NULL DEFAULT 0,
                line_total REAL NOT NULL DEFAULT 0,
                cost_amount REAL NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS stock_deliveries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_tx_id TEXT UNIQUE,
                delivery_date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                product_id INTEGER NOT NULL REFERENCES products(id),
                supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
                qty REAL NOT NULL CHECK(qty > 0),
                cost_amount REAL NOT NULL DEFAULT 0,
                payment_mode TEXT NOT NULL DEFAULT 'paid'
            );

            CREATE TABLE IF NOT EXISTS payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_tx_id TEXT UNIQUE,
                payment_date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                party_type TEXT NOT NULL CHECK(party_type IN ('customer', 'supplier')),
                customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
                supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
                amount REAL NOT NULL CHECK(amount > 0),
                note TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_tx_id TEXT UNIQUE,
                expense_date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Shop Expense',
                note TEXT NOT NULL,
                amount REAL NOT NULL CHECK(amount > 0)
            );

            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                user_id INTEGER,
                username TEXT NOT NULL,
                operation TEXT NOT NULL,
                table_name TEXT NOT NULL,
                record_id TEXT,
                sql_summary TEXT NOT NULL,
                details_json TEXT NOT NULL DEFAULT '{}'
            );

            CREATE TABLE IF NOT EXISTS schema_migrations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                migration_name TEXT NOT NULL UNIQUE,
                applied_at TEXT NOT NULL,
                applied_by TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS error_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                shop_id INTEGER NOT NULL DEFAULT 1,
                timestamp TEXT NOT NULL,
                request_id TEXT NOT NULL DEFAULT '',
                endpoint TEXT NOT NULL,
                error_category TEXT NOT NULL,
                http_status INTEGER NOT NULL DEFAULT 500,
                language TEXT NOT NULL DEFAULT 'en-IN',
                recovery_status TEXT NOT NULL DEFAULT 'reported'
            );

            CREATE TABLE IF NOT EXISTS pending_actions (
                id TEXT PRIMARY KEY,
                user_id INTEGER,
                username TEXT NOT NULL DEFAULT 'shopkeeper',
                session_id TEXT NOT NULL DEFAULT 'default',
                business_id INTEGER NOT NULL DEFAULT 1,
                tool_name TEXT NOT NULL,
                args_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                confirmation_status TEXT NOT NULL DEFAULT 'pending' CHECK(confirmation_status IN ('pending', 'confirmed', 'cancelled', 'expired', 'superseded')),
                execution_status TEXT NOT NULL DEFAULT 'not_executed' CHECK(execution_status IN ('not_executed', 'executed', 'failed')),
                result_json TEXT DEFAULT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
            CREATE INDEX IF NOT EXISTS idx_sales_product ON sales(product_id);
            CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
            CREATE INDEX IF NOT EXISTS idx_products_stock ON products(current_stock, min_stock);
            CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date, party_type);
            CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
            CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(timestamp DESC);
            CREATE INDEX IF NOT EXISTS idx_movements_prod ON stock_movements(product_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_price_hist_prod ON price_history(product_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_error_logs_ts ON error_logs(timestamp DESC);
            CREATE INDEX IF NOT EXISTS idx_pending_actions_session ON pending_actions(business_id, session_id, confirmation_status);
            """
        )

        # Ensure shop_id column exists safely on multi-table schema for shop isolation without dropping rows
        for tbl in ("users", "customers", "suppliers", "sales", "stock_deliveries", "payments", "expenses"):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
            if "shop_id" not in cols:
                conn.execute(f"ALTER TABLE {tbl} ADD COLUMN shop_id INTEGER NOT NULL DEFAULT 1")

        # Ensure additive columns exist on pre-existing DB files safely
        existing_sales_cols = {r["name"] for r in conn.execute("PRAGMA table_info(sales)").fetchall()}
        for col_name, col_def in (
            ("discount_amount", "REAL NOT NULL DEFAULT 0"),
            ("tax_amount", "REAL NOT NULL DEFAULT 0"),
            ("amount_paid", "REAL NOT NULL DEFAULT 0"),
            ("remaining_udhaar", "REAL NOT NULL DEFAULT 0"),
            ("cash_paid", "REAL NOT NULL DEFAULT 0"),
            ("upi_paid", "REAL NOT NULL DEFAULT 0"),
        ):
            if col_name not in existing_sales_cols:
                conn.execute(f"ALTER TABLE sales ADD COLUMN {col_name} {col_def}")

        existing_prod_cols = {r["name"] for r in conn.execute("PRAGMA table_info(products)").fetchall()}
        for col_name, col_def in (
            ("shop_id", "INTEGER NOT NULL DEFAULT 1"),
            ("brand", "TEXT NOT NULL DEFAULT ''"),
            ("category_id", "INTEGER"),
            ("description", "TEXT NOT NULL DEFAULT ''"),
            ("barcode", "TEXT NOT NULL DEFAULT ''"),
            ("image_data", "TEXT NOT NULL DEFAULT ''"),
            ("tax_rate", "REAL NOT NULL DEFAULT 0"),
            ("expiry_date", "TEXT NOT NULL DEFAULT ''"),
            ("created_at", "TEXT NOT NULL DEFAULT ''"),
            ("archived_at", "TEXT DEFAULT NULL"),
        ):
            if col_name not in existing_prod_cols:
                conn.execute(f"ALTER TABLE products ADD COLUMN {col_name} {col_def}")

        conn.execute("CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id, archived_at)")

        # Seed default 11 kirana categories if empty
        cat_count = conn.execute("SELECT COUNT(*) FROM categories").fetchone()[0]
        if cat_count == 0:
            now_cat = utc_now_iso()
            default_cats = [
                "Biscuits", "Snacks", "Tea and Coffee", "Rice and Grains",
                "Dairy Products", "Beverages", "Soaps and Detergents",
                "Personal Care", "Household Items", "Stationery", "Other Products"
            ]
            conn.executemany(
                "INSERT INTO categories (shop_id, name, created_at) VALUES (1, ?, ?)",
                [(c, now_cat) for c in default_cats],
            )

        # Seed default users & realistic kirana store data if empty
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count == 0:
            now = utc_now_iso()
            conn.execute(
                "INSERT INTO users (username, full_name, shop_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ("shopkeeper", "Ramesh Gupta", "Apna Kirana Store", "owner", hash_password("dukaan123"), now),
            )
            conn.execute(
                "INSERT INTO users (username, full_name, shop_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ("admin", "Store Admin", "Apna Kirana Store", "admin", hash_password("admin123"), now),
            )

            suppliers = [
                ("Sharma Wholesale", "9810011223", 1200.0, "Tea, Sugar, Staples", now),
                ("Metro Distributors", "9820044556", 650.0, "Biscuits, Oil, FMCG", now),
                ("Mother Dairy Booth", "9811177889", 0.0, "Daily milk & dairy", now),
            ]
            conn.executemany(
                "INSERT INTO suppliers (name, phone, balance, notes, updated_at) VALUES (?, ?, ?, ?, ?)",
                suppliers,
            )
            sup_map = {
                r["name"]: r["id"]
                for r in conn.execute("SELECT id, name FROM suppliers").fetchall()
            }

            products = [
                ("Tea Packets", "Beverages", ["tea", "chai", "chai patti", "chay", "चाय", "चाय पत्ती", "চা", "டீ", "టీ", "چائے"], "packet", 16.0, 20.0, 18.0, 6.0, sup_map["Sharma Wholesale"], now),
                ("Sugar", "Staples", ["sugar", "cheeni", "chini", "shakkar", "चीनी", "शक्कर", "চিনি", "சர்க்கரை", "چینی"], "kg", 39.0, 45.0, 3.0, 8.0, sup_map["Sharma Wholesale"], now),
                ("Wheat Flour (Atta)", "Staples", ["atta", "aata", "flour", "gehu", "आटा", "আটা"], "kg", 32.0, 38.0, 22.0, 10.0, sup_map["Sharma Wholesale"], now),
                ("Basmati Rice", "Staples", ["rice", "chawal", "chaawal", "basmati", "चावल", "চাল", "அரிசி"], "kg", 62.0, 75.0, 4.0, 10.0, sup_map["Sharma Wholesale"], now),
                ("Cooking Oil", "Oils", ["oil", "tel", "refined oil", "mustard oil", "तेल", "তেল", "எண்ணெய்"], "packet", 125.0, 145.0, 5.0, 6.0, sup_map["Metro Distributors"], now),
                ("Milk", "Dairy", ["milk", "doodh", "dudh", "दूध", "দুধ", "பால்", "పాలు"], "packet", 26.0, 30.0, 4.0, 10.0, sup_map["Mother Dairy Booth"], now),
                ("Parle-G Biscuit", "Snacks", ["parle-g", "parle g", "parleg", "biscuit", "biscuits", "बिस्कुट", "বিস্কুট"], "packet", 8.0, 10.0, 32.0, 10.0, sup_map["Metro Distributors"], now),
                ("Toor Dal", "Staples", ["dal", "daal", "toor dal", "arhar", "दाल", "ডাল", "பருப்பு"], "kg", 110.0, 130.0, 9.0, 5.0, sup_map["Sharma Wholesale"], now),
                ("Bath Soap", "Personal Care", ["soap", "sabun", "साबुन", "সাবান", "சோப்பு"], "piece", 28.0, 35.0, 14.0, 6.0, sup_map["Metro Distributors"], now),
                ("Salt", "Staples", ["salt", "namak", "नमक", "নুন", "உப்பு"], "packet", 17.0, 22.0, 2.0, 6.0, sup_map["Sharma Wholesale"], now),
            ]
            for p in products:
                conn.execute(
                    """
                    INSERT INTO products (name, category, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, supplier_id, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (p[0], p[1], json.dumps(p[2], ensure_ascii=False), p[3], p[4], p[5], p[6], p[7], p[8], p[9]),
                )
            prod_map = {
                r["name"]: dict(r)
                for r in conn.execute("SELECT * FROM products").fetchall()
            }

            customers = [
                ("Ravi", "9876543210", 180.0, 540.0, now),
                ("Sunita", "9811223344", 320.0, 890.0, now),
                ("Mohan", "9899001122", 95.0, 310.0, now),
                ("Kavita", "9822334455", 0.0, 420.0, now),
            ]
            conn.executemany(
                "INSERT INTO customers (name, phone, balance, total_purchases, updated_at) VALUES (?, ?, ?, ?, ?)",
                customers,
            )
            cust_map = {
                r["name"]: r["id"]
                for r in conn.execute("SELECT id, name FROM customers").fetchall()
            }

            today = date.today()
            yesterday = today - timedelta(days=1)
            two_days_ago = today - timedelta(days=2)

            seed_sales = [
                ("seed-s1", today.isoformat(), prod_map["Sugar"], None, 4.0, 180.0, "cash"),
                ("seed-s2", today.isoformat(), prod_map["Tea Packets"], None, 5.0, 100.0, "upi"),
                ("seed-s3", today.isoformat(), prod_map["Cooking Oil"], None, 2.0, 290.0, "cash"),
                ("seed-s4", today.isoformat(), prod_map["Parle-G Biscuit"], cust_map["Ravi"], 6.0, 60.0, "udhaar"),
                ("seed-s5", yesterday.isoformat(), prod_map["Wheat Flour (Atta)"], None, 5.0, 190.0, "cash"),
                ("seed-s6", yesterday.isoformat(), prod_map["Basmati Rice"], cust_map["Sunita"], 3.0, 225.0, "udhaar"),
                ("seed-s7", yesterday.isoformat(), prod_map["Milk"], None, 4.0, 120.0, "upi"),
                ("seed-s8", two_days_ago.isoformat(), prod_map["Toor Dal"], None, 2.0, 260.0, "cash"),
            ]
            for tx_id, sdate, prod, cid, qty, total, mode in seed_sales:
                unit_p = round(total / qty, 2)
                cost_amt = round(prod["purchase_price"] * qty, 2)
                conn.execute(
                    """
                    INSERT INTO sales (client_tx_id, sale_date, created_at, product_id, customer_id, qty, unit_price, total_amount, cost_amount, payment_mode, user_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                    """,
                    (tx_id, sdate, now, prod["id"], cid, qty, unit_p, total, cost_amt, mode),
                )

            conn.execute(
                "INSERT INTO stock_deliveries (client_tx_id, delivery_date, created_at, product_id, supplier_id, qty, cost_amount, payment_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                ("seed-d1", yesterday.isoformat(), now, prod_map["Parle-G Biscuit"]["id"], sup_map["Metro Distributors"], 20.0, 160.0, "paid"),
            )
            conn.execute(
                "INSERT INTO payments (client_tx_id, payment_date, created_at, party_type, customer_id, supplier_id, amount, note) VALUES (?, ?, ?, 'customer', ?, NULL, ?, ?)",
                ("seed-p1", today.isoformat(), now, cust_map["Sunita"], 150.0, "Partial udhaar payment"),
            )
            conn.execute(
                "INSERT INTO expenses (client_tx_id, expense_date, created_at, category, note, amount) VALUES (?, ?, ?, ?, ?, ?)",
                ("seed-e1", today.isoformat(), now, "Electricity & Shop", "Shop electricity & tea", 80.0),
            )
            conn.execute(
                "INSERT INTO expenses (client_tx_id, expense_date, created_at, category, note, amount) VALUES (?, ?, ?, ?, ?, ?)",
                ("seed-e2", yesterday.isoformat(), now, "Transportation", "Auto fare for stock", 110.0),
            )
            log_audit(conn, 1, "system", "CREATE", "all_tables", None, "Initialized schema, indexes, and sample kirana data", {})


def log_audit(
    conn: sqlite3.Connection,
    user_id: Optional[int],
    username: str,
    operation: str,
    table_name: str,
    record_id: Optional[Any],
    sql_summary: str,
    details: Dict[str, Any],
) -> None:
    conn.execute(
        """
        INSERT INTO audit_log (timestamp, user_id, username, operation, table_name, record_id, sql_summary, details_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            utc_now_iso(),
            user_id,
            username,
            operation,
            table_name,
            str(record_id) if record_id is not None else None,
            sql_summary,
            json.dumps(details, ensure_ascii=False),
        ),
    )


def record_stock_movement(
    conn: sqlite3.Connection,
    product_id: int,
    movement_type: str,
    quantity: float,
    previous_stock: float,
    new_stock: float,
    reason: str = "",
    transaction_id: Optional[str] = None,
    shop_id: int = 1,
) -> None:
    conn.execute(
        """
        INSERT INTO stock_movements (shop_id, product_id, movement_type, quantity, previous_stock, new_stock, reason, transaction_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (shop_id, product_id, movement_type, quantity, previous_stock, new_stock, reason, transaction_id, utc_now_iso()),
    )


def record_price_change(
    conn: sqlite3.Connection,
    product_id: int,
    old_purchase: float,
    new_purchase: float,
    old_selling: float,
    new_selling: float,
    changed_by: str = "shopkeeper",
) -> None:
    if old_purchase == new_purchase and old_selling == new_selling:
        return
    conn.execute(
        """
        INSERT INTO price_history (product_id, old_purchase_price, new_purchase_price, old_selling_price, new_selling_price, changed_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (product_id, old_purchase, new_purchase, old_selling, new_selling, changed_by, utc_now_iso()),
    )


def find_product_by_name(conn: sqlite3.Connection, name: str) -> Optional[Dict[str, Any]]:
    q = (name or "").strip().lower()
    if not q:
        return None
    rows = [dict(r) for r in conn.execute("SELECT * FROM products WHERE archived_at IS NULL ORDER BY id ASC").fetchall()]
    for r in rows:
        if r["name"].lower() == q:
            return r
        aliases = json.loads(r.get("aliases_json") or "[]")
        if any(a.lower() == q for a in aliases):
            return r
    for r in rows:
        if q in r["name"].lower() or r["name"].lower() in q:
            return r
        aliases = json.loads(r.get("aliases_json") or "[]")
        if any(a.lower() in q or q in a.lower() for a in aliases):
            return r
    return None


def find_or_create_customer(conn: sqlite3.Connection, name: str, phone: str = "") -> Dict[str, Any]:
    clean = " ".join(w.capitalize() for w in name.strip().split())
    row = conn.execute("SELECT * FROM customers WHERE LOWER(name) = LOWER(?)", (clean,)).fetchone()
    if row:
        return dict(row)
    now = utc_now_iso()
    cur = conn.execute(
        "INSERT INTO customers (name, phone, balance, total_purchases, updated_at) VALUES (?, ?, 0, 0, ?)",
        (clean, phone, now),
    )
    return dict(conn.execute("SELECT * FROM customers WHERE id = ?", (cur.lastrowid,)).fetchone())


def find_or_create_supplier(conn: sqlite3.Connection, name: str, phone: str = "") -> Dict[str, Any]:
    clean = " ".join(w.capitalize() for w in name.strip().split())
    row = conn.execute(
        "SELECT * FROM suppliers WHERE LOWER(name) = LOWER(?) OR LOWER(name) LIKE ?",
        (clean, f"%{clean.lower()}%"),
    ).fetchone()
    if row:
        return dict(row)
    now = utc_now_iso()
    cur = conn.execute(
        "INSERT INTO suppliers (name, phone, balance, notes, updated_at) VALUES (?, ?, 0, '', ?)",
        (clean, phone, now),
    )
    return dict(conn.execute("SELECT * FROM suppliers WHERE id = ?", (cur.lastrowid,)).fetchone())


def execute_sale(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Transactional INSERT into sales + sale_items + UPDATE products stock +
    UPDATE customer udhaar (supports full cash, UPI, partial, split, and full udhaar) + audit log.
    """
    client_tx_id = payload.get("client_tx_id")
    item_name = str(payload.get("item") or payload.get("product") or "").strip()
    qty = float(payload.get("qty") or payload.get("quantity") or 1)
    total_amount = float(payload.get("grand_total") if payload.get("grand_total") is not None else (payload.get("amount") or 0))
    discount_amount = float(payload.get("discount") or payload.get("discount_amount") or 0)
    tax_amount = float(payload.get("tax_amount") or 0)
    mode = str(payload.get("mode") or payload.get("payment_mode") or "cash").lower()
    if mode in ("paid", "full_cash"):
        mode = "cash"
    elif mode == "credit":
        mode = "udhaar"
    customer_name = str(payload.get("customer") or "").strip()
    sale_date = payload.get("date") or date.today().isoformat()
    unit = str(payload.get("unit") or "packet")

    items_list = payload.get("items")
    if not items_list and item_name:
        items_list = [{"product": item_name, "quantity": qty, "unit": unit, "total_price": total_amount, "unit_price": round(total_amount / qty, 2) if qty else total_amount}]

    if not items_list or total_amount < 0:
        raise ValueError("Invalid sale fields: at least one product and non-negative amount required.")
    if mode not in ("cash", "upi", "udhaar", "partial", "split"):
        raise ValueError("Invalid payment mode.")

    # Compute paid vs remaining_udhaar cleanly
    if mode == "udhaar":
        amount_paid = 0.0
        cash_paid = 0.0
        upi_paid = 0.0
        remaining_udhaar = total_amount
    elif mode == "cash":
        amount_paid = total_amount
        cash_paid = total_amount
        upi_paid = 0.0
        remaining_udhaar = 0.0
    elif mode == "upi":
        amount_paid = total_amount
        cash_paid = 0.0
        upi_paid = total_amount
        remaining_udhaar = 0.0
    else:
        cash_paid = float(payload.get("cash_paid") or 0)
        upi_paid = float(payload.get("upi_paid") or 0)
        amount_paid = float(payload.get("amount_paid") if payload.get("amount_paid") is not None else (cash_paid + upi_paid))
        amount_paid = min(total_amount, max(0.0, amount_paid))
        if cash_paid == 0 and upi_paid == 0 and amount_paid > 0:
            cash_paid = amount_paid
        remaining_udhaar = round(max(0.0, total_amount - amount_paid), 2)

    if remaining_udhaar > 0 and not customer_name:
        raise ValueError("Customer name is required when remaining balance goes to udhaar.")

    with transaction(db_path) as conn:
        if client_tx_id:
            existing = conn.execute(
                """
                SELECT s.*, p.name AS product_name, c.name AS customer_name
                FROM sales s
                JOIN products p ON p.id = s.product_id
                LEFT JOIN customers c ON c.id = s.customer_id
                WHERE s.client_tx_id = ?
                """,
                (client_tx_id,),
            ).fetchone()
            if existing:
                return {"duplicate": True, "sale": dict(existing)}

        now = utc_now_iso()
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        cust = find_or_create_customer(conn, customer_name) if customer_name else None

        resolved_lines = []
        total_cost_amount = 0.0
        total_qty_sum = 0.0
        for line in items_list:
            l_name = str(line.get("product") or line.get("item") or "").strip()
            l_qty = float(line.get("quantity") or line.get("qty") or 1)
            l_total = float(line.get("total_price") if line.get("total_price") is not None else (line.get("subtotal") or line.get("amount") or 0))
            l_unit = str(line.get("unit") or "packet")
            l_unit_p = float(line.get("unit_price") or (round(l_total / l_qty, 2) if l_qty else l_total))

            prod = find_product_by_name(conn, l_name)
            if not prod:
                cur = conn.execute(
                    "INSERT INTO products (name, category, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, updated_at) VALUES (?, 'General', ?, ?, ?, ?, 0, 5, ?)",
                    (l_name.title(), json.dumps([l_name.lower()]), l_unit, round(l_unit_p * 0.82, 2), l_unit_p, now),
                )
                prod = dict(conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone())

            new_stock = max(0.0, float(prod["current_stock"]) - l_qty)
            conn.execute("UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
            l_cost = round(float(prod["purchase_price"]) * l_qty, 2)
            total_cost_amount += l_cost
            total_qty_sum += l_qty
            resolved_lines.append({
                "product_id": prod["id"],
                "product_name": prod["name"],
                "quantity": l_qty,
                "unit_price": l_unit_p,
                "line_total": l_total,
                "cost_amount": l_cost,
                "new_stock": new_stock,
            })

        header_prod = resolved_lines[0]
        header_mode = "udhaar" if (mode == "udhaar" or (remaining_udhaar > 0 and amount_paid == 0)) else (
            "cash" if mode == "cash" else ("upi" if mode == "upi" else "udhaar")
        )
        # Note: if partial/split with remaining_udhaar == 0, record as cash/upi; otherwise record actual mode cleanly
        stored_mode = "cash" if (mode in ("partial", "split") and remaining_udhaar == 0 and cash_paid >= upi_paid) else (
            "upi" if (mode in ("partial", "split") and remaining_udhaar == 0 and upi_paid > cash_paid) else mode
        )
        # Keep backward compatibility with existing schema if 'partial'/'split' check exists
        try:
            cur = conn.execute(
                """
                INSERT INTO sales (client_tx_id, sale_date, created_at, product_id, customer_id, qty, unit_price, total_amount, cost_amount, payment_mode, discount_amount, tax_amount, amount_paid, remaining_udhaar, cash_paid, upi_paid, user_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (client_tx_id, sale_date, now, header_prod["product_id"], cust["id"] if cust else None, total_qty_sum, header_prod["unit_price"], total_amount, round(total_cost_amount, 2), stored_mode, discount_amount, tax_amount, amount_paid, remaining_udhaar, cash_paid, upi_paid, uid),
            )
        except sqlite3.IntegrityError:
            cur = conn.execute(
                """
                INSERT INTO sales (client_tx_id, sale_date, created_at, product_id, customer_id, qty, unit_price, total_amount, cost_amount, payment_mode, discount_amount, tax_amount, amount_paid, remaining_udhaar, cash_paid, upi_paid, user_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (client_tx_id, sale_date, now, header_prod["product_id"], cust["id"] if cust else None, total_qty_sum, header_prod["unit_price"], total_amount, round(total_cost_amount, 2), header_mode, discount_amount, tax_amount, amount_paid, remaining_udhaar, cash_paid, upi_paid, uid),
            )

        sale_id = cur.lastrowid
        for line in resolved_lines:
            conn.execute(
                "INSERT INTO sale_items (sale_id, product_id, product_name, quantity, unit_price, line_total, cost_amount) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (sale_id, line["product_id"], line["product_name"], line["quantity"], line["unit_price"], line["line_total"], line["cost_amount"]),
            )
            prev_s = round(line["new_stock"] + line["quantity"], 2)
            record_stock_movement(conn, line["product_id"], "sale", line["quantity"], prev_s, line["new_stock"], f"Sale #{sale_id}", client_tx_id)

        if cust:
            new_bal = round(float(cust["balance"]) + remaining_udhaar, 2)
            new_tot = round(float(cust["total_purchases"]) + total_amount, 2)
            conn.execute("UPDATE customers SET balance=?, total_purchases=?, updated_at=? WHERE id=?", (new_bal, new_tot, now, cust["id"]))
            cust["balance"] = new_bal

        log_audit(
            conn,
            uid,
            uname,
            "INSERT",
            "sales",
            sale_id,
            f"Bill #{sale_id}: {len(resolved_lines)} item(s), Total ₹{total_amount}, Paid ₹{amount_paid}, Udhaar ₹{remaining_udhaar}",
            {"sale_id": sale_id, "items": resolved_lines, "total_amount": total_amount, "amount_paid": amount_paid, "remaining_udhaar": remaining_udhaar},
        )
        row = dict(
            conn.execute(
                """
                SELECT s.*, p.name AS product_name, p.unit AS unit, c.name AS customer_name
                FROM sales s
                JOIN products p ON p.id = s.product_id
                LEFT JOIN customers c ON c.id = s.customer_id
                WHERE s.id = ?
                """,
                (sale_id,),
            ).fetchone()
        )
        row["items"] = resolved_lines
        return {
            "duplicate": False,
            "sale": row,
            "items": resolved_lines,
            "total_amount": total_amount,
            "amount_paid": amount_paid,
            "remaining_udhaar": remaining_udhaar,
            "new_stock": header_prod["new_stock"],
            "customer_balance": cust["balance"] if cust else None,
        }


def execute_stock_delivery(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    client_tx_id = payload.get("client_tx_id")
    item_name = str(payload.get("item") or "").strip()
    qty = float(payload.get("qty") or 1)
    cost_amount = float(payload.get("amount") or 0)
    supplier_name = str(payload.get("supplier") or "").strip()
    mode = str(payload.get("mode") or "paid").lower()
    delivery_date = payload.get("date") or date.today().isoformat()
    unit = str(payload.get("unit") or "unit")

    if not item_name or qty <= 0:
        raise ValueError("Item name and positive quantity required.")

    with transaction(db_path) as conn:
        if client_tx_id:
            existing = conn.execute("SELECT * FROM stock_deliveries WHERE client_tx_id = ?", (client_tx_id,)).fetchone()
            if existing:
                return {"duplicate": True, "delivery": dict(existing)}

        now = utc_now_iso()
        prod = find_product_by_name(conn, item_name)
        if not prod:
            unit_cost = round(cost_amount / qty, 2) if cost_amount > 0 else 0.0
            cur = conn.execute(
                """
                INSERT INTO products (name, category, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, updated_at)
                VALUES (?, 'General', ?, ?, ?, ?, 0, 5, ?)
                """,
                (item_name.title(), json.dumps([item_name.lower()]), unit, unit_cost, round(unit_cost * 1.2, 2), now),
            )
            prod = dict(conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone())

        new_stock = round(float(prod["current_stock"]) + qty, 2)
        conn.execute("UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))

        sup = None
        if supplier_name:
            sup = find_or_create_supplier(conn, supplier_name)
            if cost_amount > 0 and mode in ("credit", "udhaar"):
                conn.execute(
                    "UPDATE suppliers SET balance = balance + ?, updated_at = ? WHERE id = ?",
                    (cost_amount, now, sup["id"]),
                )

        cur = conn.execute(
            """
            INSERT INTO stock_deliveries (client_tx_id, delivery_date, created_at, product_id, supplier_id, qty, cost_amount, payment_mode)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (client_tx_id, delivery_date, now, prod["id"], sup["id"] if sup else None, qty, cost_amount, mode),
        )
        del_id = cur.lastrowid

        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(
            conn,
            uid,
            uname,
            "UPDATE",
            "products",
            prod["id"],
            f"INSERT stock_deliveries (+{qty} {prod['name']}); UPDATE products stock -> {new_stock}",
            {"delivery_id": del_id, "product": prod["name"], "qty": qty, "new_stock": new_stock},
        )
        return {"duplicate": False, "product": prod["name"], "unit": prod["unit"], "added_qty": qty, "new_stock": new_stock}


def execute_customer_payment(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    client_tx_id = payload.get("client_tx_id")
    customer_name = str(payload.get("customer") or "").strip()
    amount = float(payload.get("amount") or 0)
    pay_date = payload.get("date") or date.today().isoformat()
    note = str(payload.get("note") or "Udhaar payment")

    if not customer_name or amount <= 0:
        raise ValueError("Customer name and positive amount required.")

    with transaction(db_path) as conn:
        if client_tx_id:
            existing = conn.execute("SELECT * FROM payments WHERE client_tx_id = ?", (client_tx_id,)).fetchone()
            if existing:
                return {"duplicate": True, "payment": dict(existing)}

        now = utc_now_iso()
        cust = find_or_create_customer(conn, customer_name)
        new_balance = max(0.0, round(float(cust["balance"]) - amount, 2))
        conn.execute("UPDATE customers SET balance = ?, updated_at = ? WHERE id = ?", (new_balance, now, cust["id"]))

        cur = conn.execute(
            """
            INSERT INTO payments (client_tx_id, payment_date, created_at, party_type, customer_id, supplier_id, amount, note)
            VALUES (?, ?, ?, 'customer', ?, NULL, ?, ?)
            """,
            (client_tx_id, pay_date, now, cust["id"], amount, note),
        )
        pay_id = cur.lastrowid
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(
            conn,
            uid,
            uname,
            "UPDATE",
            "customers",
            cust["id"],
            f"INSERT payments (customer {cust['name']} ₹{amount}); UPDATE customers balance -> ₹{new_balance}",
            {"payment_id": pay_id, "customer": cust["name"], "amount": amount, "remaining_balance": new_balance},
        )
        return {"duplicate": False, "customer": cust["name"], "amount": amount, "remaining_balance": new_balance}


def execute_supplier_payment(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    client_tx_id = payload.get("client_tx_id")
    supplier_name = str(payload.get("supplier") or "").strip()
    amount = float(payload.get("amount") or 0)
    pay_date = payload.get("date") or date.today().isoformat()
    note = str(payload.get("note") or "Supplier payment")

    if not supplier_name or amount <= 0:
        raise ValueError("Supplier name and positive amount required.")

    with transaction(db_path) as conn:
        if client_tx_id:
            existing = conn.execute("SELECT * FROM payments WHERE client_tx_id = ?", (client_tx_id,)).fetchone()
            if existing:
                return {"duplicate": True, "payment": dict(existing)}

        now = utc_now_iso()
        sup = find_or_create_supplier(conn, supplier_name)
        new_balance = max(0.0, round(float(sup["balance"]) - amount, 2))
        conn.execute("UPDATE suppliers SET balance = ?, updated_at = ? WHERE id = ?", (new_balance, now, sup["id"]))

        cur = conn.execute(
            """
            INSERT INTO payments (client_tx_id, payment_date, created_at, party_type, customer_id, supplier_id, amount, note)
            VALUES (?, ?, ?, 'supplier', NULL, ?, ?, ?)
            """,
            (client_tx_id, pay_date, now, sup["id"], amount, note),
        )
        pay_id = cur.lastrowid
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(
            conn,
            uid,
            uname,
            "UPDATE",
            "suppliers",
            sup["id"],
            f"INSERT payments (supplier {sup['name']} ₹{amount}); UPDATE suppliers balance -> ₹{new_balance}",
            {"payment_id": pay_id, "supplier": sup["name"], "amount": amount, "remaining_balance": new_balance},
        )
        return {"duplicate": False, "supplier": sup["name"], "amount": amount, "remaining_balance": new_balance}


def execute_expense(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    client_tx_id = payload.get("client_tx_id")
    note = str(payload.get("item") or payload.get("note") or "Shop Expense").strip()
    category = str(payload.get("category") or "Shop Expense").strip()
    amount = float(payload.get("amount") or 0)
    exp_date = payload.get("date") or date.today().isoformat()

    if amount <= 0:
        raise ValueError("Expense amount must be positive.")

    with transaction(db_path) as conn:
        if client_tx_id:
            existing = conn.execute("SELECT * FROM expenses WHERE client_tx_id = ?", (client_tx_id,)).fetchone()
            if existing:
                return {"duplicate": True, "expense": dict(existing)}

        now = utc_now_iso()
        cur = conn.execute(
            "INSERT INTO expenses (client_tx_id, expense_date, created_at, category, note, amount) VALUES (?, ?, ?, ?, ?, ?)",
            (client_tx_id, exp_date, now, category, note, amount),
        )
        exp_id = cur.lastrowid
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(
            conn,
            uid,
            uname,
            "INSERT",
            "expenses",
            exp_id,
            f"INSERT INTO expenses ({note}, ₹{amount})",
            {"expense_id": exp_id, "note": note, "amount": amount},
        )
        return {"duplicate": False, "id": exp_id, "note": note, "category": category, "amount": amount}


def execute_add_product(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """INSERT new product (or update existing) with full metadata, category link, price history & stock movement."""
    client_tx_id = payload.get("client_tx_id")
    shop_id = int(payload.get("shop_id") or 1)
    name = str(payload.get("product_name") or payload.get("item") or payload.get("name") or "").strip()
    brand = str(payload.get("brand") or "").strip()
    category = str(payload.get("category") or "Other Products").strip()
    description = str(payload.get("description") or "").strip()
    unit = str(payload.get("unit") or "packet").strip()
    purchase_price = float(payload.get("purchase_price") or 0)
    selling_price = float(payload.get("selling_price") or payload.get("amount") or 0)
    opening_stock = float(payload.get("opening_stock") if payload.get("opening_stock") is not None else (payload.get("quantity") or payload.get("qty") or 0))
    min_stock = float(payload.get("min_stock") if payload.get("min_stock") is not None else 5)
    barcode = str(payload.get("barcode") or "").strip()
    image_data = str(payload.get("image_data") or payload.get("image_url") or "").strip()
    expiry_date = str(payload.get("expiry_date") or "").strip()
    supplier_name = str(payload.get("supplier_name") or "").strip()
    mode_action = str(payload.get("product_action") or "auto")

    if not name:
        raise ValueError("Product name is required.")
    if selling_price < 0 or purchase_price < 0 or opening_stock < 0:
        raise ValueError("Prices and opening stock cannot be negative.")

    with transaction(db_path) as conn:
        if client_tx_id:
            dup = conn.execute("SELECT * FROM audit_log WHERE details_json LIKE ? LIMIT 1", (f'%{client_tx_id}%',)).fetchone()
            if dup:
                prod = find_product_by_name(conn, name)
                return {"duplicate": True, "product": prod}

        now = utc_now_iso()
        cat_row = conn.execute("SELECT id, name FROM categories WHERE shop_id=? AND LOWER(name)=LOWER(?)", (shop_id, category)).fetchone()
        if not cat_row:
            cur_c = conn.execute("INSERT INTO categories (shop_id, name, created_at) VALUES (?, ?, ?)", (shop_id, category, now))
            cat_id = cur_c.lastrowid
        else:
            cat_id = cat_row["id"]
            category = cat_row["name"]

        sup_id = None
        if supplier_name:
            sup = find_or_create_supplier(conn, supplier_name)
            sup_id = sup["id"]

        existing = conn.execute("SELECT * FROM products WHERE shop_id=? AND LOWER(name) = LOWER(?) AND archived_at IS NULL", (shop_id, name)).fetchone()
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"

        if existing and mode_action != "create_new":
            ex = dict(existing)
            prev_stock = float(ex["current_stock"])
            new_stock = round(prev_stock + opening_stock, 2)
            new_sell = selling_price if selling_price > 0 else float(ex["selling_price"])
            new_purch = purchase_price if purchase_price > 0 else float(ex["purchase_price"])
            conn.execute(
                """
                UPDATE products
                SET brand=COALESCE(NULLIF(?, ''), brand), category=?, category_id=?, description=COALESCE(NULLIF(?, ''), description),
                    unit=?, purchase_price=?, selling_price=?, current_stock=?, min_stock=?,
                    barcode=COALESCE(NULLIF(?, ''), barcode), image_data=COALESCE(NULLIF(?, ''), image_data),
                    expiry_date=COALESCE(NULLIF(?, ''), expiry_date), supplier_id=COALESCE(?, supplier_id), updated_at=?
                WHERE id=?
                """,
                (brand, category or ex["category"], cat_id, description, unit or ex["unit"], new_purch, new_sell, new_stock, min_stock, barcode, image_data, expiry_date, sup_id, now, ex["id"]),
            )
            record_price_change(conn, ex["id"], float(ex["purchase_price"]), new_purch, float(ex["selling_price"]), new_sell, uname)
            if opening_stock > 0:
                record_stock_movement(conn, ex["id"], "add", opening_stock, prev_stock, new_stock, "Product update/restock", client_tx_id, shop_id)
            updated = dict(conn.execute("SELECT * FROM products WHERE id=?", (ex["id"],)).fetchone())
            log_audit(conn, uid, uname, "UPDATE", "products", ex["id"], f"Updated product {updated['name']} (₹{new_sell}, stock {new_stock})", {"client_tx_id": client_tx_id})
            return {"duplicate": False, "action": "updated", "product": updated}

        final_name = name.title()
        if existing and mode_action == "create_new":
            final_name = f"{name.title()} ({unit})"
            if conn.execute("SELECT id FROM products WHERE LOWER(name)=LOWER(?)", (final_name,)).fetchone():
                final_name = f"{name.title()} #{int(datetime.now().timestamp()) % 1000}"

        aliases = list({final_name.lower(), name.lower(), brand.lower()} - {""})
        cur = conn.execute(
            """
            INSERT INTO products (shop_id, name, brand, category, category_id, description, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, barcode, image_data, supplier_id, expiry_date, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (shop_id, final_name, brand, category, cat_id, description, json.dumps(aliases, ensure_ascii=False), unit, purchase_price, selling_price, opening_stock, min_stock, barcode, image_data, sup_id, expiry_date, now, now),
        )
        pid = cur.lastrowid
        if opening_stock > 0:
            record_stock_movement(conn, pid, "initial", opening_stock, 0.0, opening_stock, "Opening stock", client_tx_id, shop_id)
        created = dict(conn.execute("SELECT * FROM products WHERE id=?", (pid,)).fetchone())
        log_audit(conn, uid, uname, "INSERT", "products", pid, f"Added product {final_name} (₹{selling_price}, stock {opening_stock} {unit})", {"client_tx_id": client_tx_id})
        return {"duplicate": False, "action": "created", "product": created}


def execute_price_update(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    item_name = str(payload.get("item") or payload.get("product") or "").strip()
    new_price = float(payload.get("amount") or payload.get("unit_price") or 0)
    if not item_name or new_price <= 0:
        raise ValueError("Product name and positive selling price required.")

    with transaction(db_path) as conn:
        prod = find_product_by_name(conn, item_name)
        if not prod:
            raise LookupError(f"Product '{item_name}' not found.")
        now = utc_now_iso()
        old_price = float(prod["selling_price"])
        conn.execute("UPDATE products SET selling_price = ?, updated_at = ? WHERE id = ?", (new_price, now, prod["id"]))
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        record_price_change(conn, prod["id"], float(prod["purchase_price"]), float(prod["purchase_price"]), old_price, new_price, uname)
        uid = int(user["sub"]) if user and user.get("sub") else None
        log_audit(conn, uid, uname, "UPDATE", "products", prod["id"], f"UPDATE products SET selling_price={new_price} WHERE id={prod['id']}", {"old_price": old_price, "new_price": new_price})
        return {"product": prod["name"], "old_price": old_price, "new_price": new_price}


def execute_return(
    payload: Dict[str, Any],
    user: Optional[Dict[str, Any]] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    item_name = str(payload.get("item") or payload.get("product") or "").strip()
    qty = float(payload.get("qty") or payload.get("quantity") or 1)
    refund_amount = float(payload.get("amount") or payload.get("total_price") or 0)
    customer_name = str(payload.get("customer") or "").strip()
    if not item_name or qty <= 0 or refund_amount < 0:
        raise ValueError("Product, positive quantity, and non-negative refund amount required.")

    with transaction(db_path) as conn:
        prod = find_product_by_name(conn, item_name)
        if not prod:
            raise LookupError(f"Product '{item_name}' not found.")
        now = utc_now_iso()
        new_stock = round(float(prod["current_stock"]) + qty, 2)
        conn.execute("UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?", (new_stock, now, prod["id"]))
        if customer_name:
            cust = find_or_create_customer(conn, customer_name)
            new_bal = max(0.0, round(float(cust["balance"]) - refund_amount, 2))
            conn.execute("UPDATE customers SET balance = ?, updated_at = ? WHERE id = ?", (new_bal, now, cust["id"]))
        if refund_amount > 0:
            conn.execute(
                "INSERT INTO expenses (client_tx_id, expense_date, created_at, category, note, amount) VALUES (?, ?, ?, 'Return/Refund', ?, ?)",
                (payload.get("client_tx_id"), date.today().isoformat(), now, f"Return: {qty:g} {prod['name']}", refund_amount),
            )
        uid = int(user["sub"]) if user and user.get("sub") else None
        uname = user.get("username", "shopkeeper") if user else "shopkeeper"
        log_audit(conn, uid, uname, "UPDATE", "products", prod["id"], f"Return {qty} {prod['name']} (refund ₹{refund_amount})", {"qty": qty, "refund": refund_amount, "customer": customer_name})
        return {"product": prod["name"], "qty": qty, "refund_amount": refund_amount, "new_stock": new_stock}


def execute_delete_record(
    table_name: str,
    record_id: int,
    confirmed: bool,
    user: Dict[str, Any],
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Controlled DELETE with confirmation and automatic reversal/audit logging."""
    if not confirmed:
        raise ValueError("Explicit confirmation is required before deleting records.")
    if table_name not in ("sales", "expenses", "products", "customers"):
        raise ValueError("Unsupported table for deletion.")

    with transaction(db_path) as conn:
        row = conn.execute(f"SELECT * FROM {table_name} WHERE id = ?", (record_id,)).fetchone()
        if not row:
            raise LookupError("Record not found.")
        row_dict = dict(row)

        if table_name == "sales":
            # Restore product stock for all line items in sale_items (or header fallback) and reverse udhaar
            line_items = conn.execute("SELECT product_id, quantity FROM sale_items WHERE sale_id = ?", (record_id,)).fetchall()
            if line_items:
                for li in line_items:
                    conn.execute(
                        "UPDATE products SET current_stock = current_stock + ? WHERE id = ?",
                        (li["quantity"], li["product_id"]),
                    )
            else:
                conn.execute(
                    "UPDATE products SET current_stock = current_stock + ? WHERE id = ?",
                    (row_dict["qty"], row_dict["product_id"]),
                )
            udhaar_rev = float(row_dict.get("remaining_udhaar") or 0)
            if udhaar_rev == 0 and row_dict["payment_mode"] == "udhaar":
                udhaar_rev = float(row_dict["total_amount"])
            if udhaar_rev > 0 and row_dict["customer_id"]:
                conn.execute(
                    "UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?",
                    (udhaar_rev, row_dict["customer_id"]),
                )
        elif table_name in ("products", "customers") and user.get("role") not in ("owner", "admin"):
            raise PermissionError("Only shop owner or admin can delete master records.")

        conn.execute(f"DELETE FROM {table_name} WHERE id = ?", (record_id,))
        log_audit(
            conn,
            int(user["sub"]),
            user["username"],
            "DELETE",
            table_name,
            record_id,
            f"DELETE FROM {table_name} WHERE id = {record_id}",
            row_dict,
        )
        return {"deleted": True, "table": table_name, "id": record_id}


def execute_controlled_alter(
    table_name: str,
    column_name: str,
    column_type: str,
    user: Dict[str, Any],
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Admin-only controlled ALTER TABLE ADD COLUMN with strict identifier validation."""
    if user.get("role") != "admin":
        raise PermissionError("Only administrators can execute ALTER migrations.")
    if table_name not in ALLOWED_ALTER_TABLES:
        raise ValueError(f"Table '{table_name}' cannot be altered.")
    if column_type.upper() not in ALLOWED_COLUMN_TYPES:
        raise ValueError(f"Column type '{column_type}' is not allowed.")
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,30}", column_name):
        raise ValueError("Column name must be lowercase alphanumeric + underscore (2-31 chars).")

    migration_name = f"alter_{table_name}_add_{column_name}_{column_type.lower()}"
    with transaction(db_path) as conn:
        cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({table_name})").fetchall()]
        if column_name in cols:
            raise ValueError(f"Column '{column_name}' already exists on '{table_name}'.")

        sql = f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_type.upper()}"
        conn.execute(sql)
        now = utc_now_iso()
        conn.execute(
            "INSERT INTO schema_migrations (migration_name, applied_at, applied_by) VALUES (?, ?, ?)",
            (migration_name, now, user["username"]),
        )
        log_audit(
            conn,
            int(user["sub"]),
            user["username"],
            "ALTER",
            table_name,
            None,
            sql,
            {"migration": migration_name},
        )
        return {"applied": True, "migration": migration_name, "sql": sql}


def log_error_event(
    endpoint: str,
    error_category: str,
    http_status: int = 500,
    language: str = "en-IN",
    recovery_status: str = "reported",
    request_id: str = "",
    shop_id: int = 1,
    db_path: Optional[str] = None,
) -> None:
    """Persist structured non-sensitive operational error telemetry."""
    try:
        with transaction(db_path) as conn:
            conn.execute(
                """
                INSERT INTO error_logs (shop_id, timestamp, request_id, endpoint, error_category, http_status, language, recovery_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (shop_id, utc_now_iso(), str(request_id or "")[:64], str(endpoint)[:120], str(error_category)[:64], int(http_status), str(language or "en-IN")[:16], str(recovery_status)[:64]),
            )
    except Exception:
        pass


def get_diagnostics_report(shop_id: int = 1, db_path: Optional[str] = None) -> Dict[str, Any]:
    """Admin-safe voice & database health report (never exposes keys, passwords, or PII)."""
    conn = get_connection(db_path)
    db_ok = False
    prod_ok = False
    sales_ok = False
    cust_ok = False
    prod_count = 0
    sales_count = 0
    cust_count = 0
    last_sync = ""
    errors: List[Dict[str, Any]] = []
    try:
        conn.execute("SELECT 1").fetchone()
        db_ok = True
        prod_count = conn.execute("SELECT COUNT(*) FROM products WHERE shop_id = ? AND archived_at IS NULL", (shop_id,)).fetchone()[0]
        prod_ok = True
        sales_count = conn.execute("SELECT COUNT(*) FROM sales WHERE shop_id = ?", (shop_id,)).fetchone()[0]
        sales_ok = True
        cust_count = conn.execute("SELECT COUNT(*) FROM customers WHERE shop_id = ?", (shop_id,)).fetchone()[0]
        cust_ok = True
        row_sync = conn.execute("SELECT MAX(timestamp) FROM audit_log").fetchone()
        last_sync = row_sync[0] if row_sync and row_sync[0] else ""
        errors = [
            dict(r)
            for r in conn.execute(
                "SELECT id, timestamp, request_id, endpoint, error_category, http_status, language, recovery_status FROM error_logs WHERE shop_id = ? ORDER BY id DESC LIMIT 50",
                (shop_id,),
            ).fetchall()
        ]
    except Exception:
        pass
    finally:
        conn.close()
    return {
        "database_status": {
            "connected": db_ok,
            "product_fetching": "ok" if prod_ok else "error",
            "sales_fetching": "ok" if sales_ok else "error",
            "customer_fetching": "ok" if cust_ok else "error",
            "active_products_count": prod_count,
            "sales_records_count": sales_count,
            "customers_count": cust_count,
            "last_successful_sync": last_sync,
        },
        "error_logs": errors,
    }


def get_dashboard_and_analytics(db_path: Optional[str] = None, shop_id: int = 1) -> Dict[str, Any]:
    """Read-only analytical query using SELECT, JOIN, GROUP BY, ORDER BY, WHERE scoped to shop_id."""
    today_dt = shop_today()
    today_str = today_dt.isoformat()
    yesterday_str = (today_dt - timedelta(days=1)).isoformat()
    week_start_str = (today_dt - timedelta(days=6)).isoformat()

    conn = get_connection(db_path)
    try:
        today_totals = dict(
            conn.execute(
                """
                SELECT
                    COUNT(*) AS sales_count,
                    COALESCE(SUM(total_amount), 0) AS total_sales,
                    COALESCE(SUM(CASE WHEN payment_mode = 'cash' THEN total_amount ELSE 0 END), 0) AS cash_sales,
                    COALESCE(SUM(CASE WHEN payment_mode = 'upi' THEN total_amount ELSE 0 END), 0) AS upi_sales,
                    COALESCE(SUM(CASE WHEN payment_mode = 'udhaar' THEN total_amount ELSE 0 END), 0) AS udhaar_sales,
                    COALESCE(SUM(total_amount - cost_amount), 0) AS gross_profit
                FROM sales
                WHERE shop_id = ? AND sale_date = ?
                """,
                (shop_id, today_str),
            ).fetchone()
        )

        yesterday_totals = dict(
            conn.execute(
                """
                SELECT
                    COUNT(*) AS sales_count,
                    COALESCE(SUM(total_amount), 0) AS total_sales,
                    COALESCE(SUM(total_amount - cost_amount), 0) AS gross_profit
                FROM sales
                WHERE shop_id = ? AND sale_date = ?
                """,
                (shop_id, yesterday_str),
            ).fetchone()
        )

        weekly_totals = dict(
            conn.execute(
                """
                SELECT
                    COUNT(*) AS sales_count,
                    COALESCE(SUM(total_amount), 0) AS total_sales,
                    COALESCE(SUM(total_amount - cost_amount), 0) AS gross_profit
                FROM sales
                WHERE shop_id = ? AND sale_date >= ? AND sale_date <= ?
                """,
                (shop_id, week_start_str, today_str),
            ).fetchone()
        )

        monthly_totals = dict(
            conn.execute(
                """
                SELECT
                    COUNT(*) AS sales_count,
                    COALESCE(SUM(total_amount), 0) AS total_sales,
                    COALESCE(SUM(total_amount - cost_amount), 0) AS gross_profit
                FROM sales
                WHERE shop_id = ? AND substr(sale_date, 1, 7) = ?
                """,
                (shop_id, today_str[:7]),
            ).fetchone()
        )

        expenses_today = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE shop_id = ? AND expense_date = ?",
            (shop_id, today_str),
        ).fetchone()[0]

        weekly_expenses = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE shop_id = ? AND expense_date >= ? AND expense_date <= ?",
            (shop_id, week_start_str, today_str),
        ).fetchone()[0]

        monthly_expenses = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE shop_id = ? AND substr(expense_date, 1, 7) = ?",
            (shop_id, today_str[:7]),
        ).fetchone()[0]

        collected_today = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE shop_id = ? AND payment_date = ? AND party_type = 'customer'",
            (shop_id, today_str),
        ).fetchone()[0]

        supplier_paid_today = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE shop_id = ? AND payment_date = ? AND party_type = 'supplier'",
            (shop_id, today_str),
        ).fetchone()[0]

        missing_cost_sales = conn.execute(
            "SELECT COUNT(*) FROM sales s JOIN products p ON p.id = s.product_id WHERE s.shop_id = ? AND s.sale_date = ? AND p.purchase_price <= 0",
            (shop_id, today_str),
        ).fetchone()[0]

        slow_moving = [
            dict(r)
            for r in conn.execute(
                """
                SELECT p.id, p.name, p.unit, p.current_stock, COALESCE(SUM(s.qty), 0) AS recent_qty
                FROM products p
                LEFT JOIN sales s ON s.product_id = p.id
                WHERE p.shop_id = ? AND p.archived_at IS NULL
                GROUP BY p.id, p.name, p.unit, p.current_stock
                ORDER BY recent_qty ASC, p.current_stock DESC
                LIMIT 5
                """,
                (shop_id,),
            ).fetchall()
        ]

        top_products = [
            dict(r)
            for r in conn.execute(
                """
                SELECT p.id, p.name, p.unit, SUM(s.qty) AS total_qty, SUM(s.total_amount) AS total_revenue
                FROM sales s
                JOIN products p ON p.id = s.product_id
                WHERE s.shop_id = ? AND s.sale_date = ?
                GROUP BY p.id, p.name, p.unit
                ORDER BY total_revenue DESC, total_qty DESC
                """,
                (shop_id, today_str),
            ).fetchall()
        ]

        low_stock = [
            dict(r)
            for r in conn.execute(
                """
                SELECT p.*, s.name AS supplier_name
                FROM products p
                LEFT JOIN suppliers s ON s.id = p.supplier_id
                WHERE p.shop_id = ? AND p.archived_at IS NULL AND p.current_stock <= p.min_stock
                ORDER BY (p.current_stock - p.min_stock) ASC, p.current_stock ASC
                """,
                (shop_id,),
            ).fetchall()
        ]

        daily_trend = [
            dict(r)
            for r in conn.execute(
                """
                SELECT
                    s.sale_date AS day,
                    COALESCE(SUM(s.total_amount), 0) AS sales,
                    COALESCE(SUM(s.total_amount - s.cost_amount), 0) AS gross_profit,
                    COALESCE((SELECT SUM(e.amount) FROM expenses e WHERE e.shop_id = s.shop_id AND e.expense_date = s.sale_date), 0) AS expenses
                FROM sales s
                WHERE s.shop_id = ?
                GROUP BY s.sale_date
                ORDER BY s.sale_date DESC
                LIMIT 14
                """,
                (shop_id,),
            ).fetchall()
        ]
        daily_trend.reverse()

        recent_sales = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.id, s.sale_date, s.created_at, s.qty, s.total_amount, s.payment_mode,
                       p.name AS product_name, p.unit, c.name AS customer_name
                FROM sales s
                JOIN products p ON p.id = s.product_id
                LEFT JOIN customers c ON c.id = s.customer_id
                WHERE s.shop_id = ?
                ORDER BY s.id DESC
                LIMIT 20
                """,
                (shop_id,),
            ).fetchall()
        ]

        customers = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM customers WHERE shop_id = ? ORDER BY balance DESC, total_purchases DESC",
                (shop_id,),
            ).fetchall()
        ]

        suppliers = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM suppliers WHERE shop_id = ? ORDER BY balance DESC, name ASC",
                (shop_id,),
            ).fetchall()
        ]

        products = [
            dict(r)
            for r in conn.execute(
                """
                SELECT p.*, s.name AS supplier_name
                FROM products p
                LEFT JOIN suppliers s ON s.id = p.supplier_id
                WHERE p.shop_id = ? AND p.archived_at IS NULL
                ORDER BY (p.current_stock - p.min_stock) ASC, p.name ASC
                """,
                (shop_id,),
            ).fetchall()
        ]

        expenses = [
            dict(r)
            for r in conn.execute("SELECT * FROM expenses WHERE shop_id = ? ORDER BY id DESC LIMIT 30", (shop_id,)).fetchall()
        ]

        payments = [
            dict(r)
            for r in conn.execute(
                """
                SELECT pay.*, c.name AS customer_name, sup.name AS supplier_name
                FROM payments pay
                LEFT JOIN customers c ON c.id = pay.customer_id
                LEFT JOIN suppliers sup ON sup.id = pay.supplier_id
                WHERE pay.shop_id = ?
                ORDER BY pay.id DESC
                LIMIT 30
                """,
                (shop_id,),
            ).fetchall()
        ]

        deliveries = [
            dict(r)
            for r in conn.execute(
                """
                SELECT d.*, p.name AS product_name, p.unit, sup.name AS supplier_name
                FROM stock_deliveries d
                JOIN products p ON p.id = d.product_id
                LEFT JOIN suppliers sup ON sup.id = d.supplier_id
                WHERE d.shop_id = ?
                ORDER BY d.id DESC
                LIMIT 20
                """,
                (shop_id,),
            ).fetchall()
        ]

        inv_purchase_dec = sum(
            (Decimal(str(p["current_stock"])) * Decimal(str(p["purchase_price"])) for p in products if float(p["current_stock"]) > 0),
            Decimal("0"),
        )
        inv_selling_dec = sum(
            (Decimal(str(p["current_stock"])) * Decimal(str(p["selling_price"])) for p in products if float(p["current_stock"]) > 0),
            Decimal("0"),
        )
        out_of_stock_count = sum(1 for p in products if float(p["current_stock"]) <= 0)
        total_udhaar = round(sum(float(c["balance"]) for c in customers if float(c["balance"]) > 0), 2)
        total_supplier_due = round(sum(float(s["balance"]) for s in suppliers if float(s["balance"]) > 0), 2)
        net_profit_today = round(float(today_totals["gross_profit"]) - float(expenses_today), 2)
        monthly_sales = float(monthly_totals["total_sales"])

        return {
            "today": today_str,
            "yesterday": yesterday_str,
            "week_start": week_start_str,
            "month": today_str[:7],
            "last_sync_at": utc_now_iso(),
            "summary": {
                **today_totals,
                "weekly_sales": round(float(weekly_totals["total_sales"]), 2),
                "weekly_sales_count": int(weekly_totals["sales_count"]),
                "weekly_gross_profit": round(float(weekly_totals["gross_profit"]), 2),
                "weekly_expenses": round(float(weekly_expenses), 2),
                "monthly_sales": round(monthly_sales, 2),
                "monthly_sales_count": int(monthly_totals["sales_count"]),
                "monthly_gross_profit": round(float(monthly_totals["gross_profit"]), 2),
                "monthly_expenses": round(float(monthly_expenses), 2),
                "expenses_today": round(float(expenses_today), 2),
                "collected_today": round(float(collected_today), 2),
                "supplier_paid_today": round(float(supplier_paid_today), 2),
                "reliable_profit_available": bool(missing_cost_sales == 0),
                "net_profit_today": net_profit_today,
                "total_udhaar": total_udhaar,
                "total_supplier_due": total_supplier_due,
                "total_stock_items": len(products),
                "low_stock_count": len(low_stock),
                "out_of_stock_count": out_of_stock_count,
                "inventory_purchase_value": float(inv_purchase_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                "inventory_selling_value": float(inv_selling_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                "yesterday_sales": round(float(yesterday_totals["total_sales"]), 2),
                "yesterday_sales_count": int(yesterday_totals["sales_count"]),
                "sales_diff_vs_yesterday": round(float(today_totals["total_sales"]) - float(yesterday_totals["total_sales"]), 2),
            },
            "top_products": top_products,
            "slow_moving": slow_moving,
            "low_stock": low_stock,
            "daily_trend": daily_trend,
            "recent_sales": recent_sales,
            "customers": customers,
            "suppliers": suppliers,
            "products": products,
            "expenses": expenses,
            "payments": payments,
            "deliveries": deliveries,
        }
    finally:
        conn.close()
