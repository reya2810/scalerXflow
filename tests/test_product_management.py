import os
import tempfile
import unittest
from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend import db
from backend.main import app


class ProductManagementAndAnalysisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        tmp.close()
        cls.db_path = tmp.name
        os.environ["DUKAAN_DB_PATH"] = cls.db_path
        db.init_db(cls.db_path)
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        if os.path.exists(cls.db_path):
            os.unlink(cls.db_path)

    def test_01_categories_create_and_rename(self):
        cats = self.client.get("/api/categories").json()["categories"]
        names = {c["name"] for c in cats}
        for req_cat in ("Biscuits", "Snacks", "Tea and Coffee", "Rice and Grains", "Dairy Products", "Beverages", "Soaps and Detergents", "Personal Care", "Household Items", "Stationery", "Other Products"):
            self.assertIn(req_cat, names)

        created = self.client.post("/api/categories", json={"name": "Dry Fruits"}).json()["category"]
        renamed = self.client.put(f"/api/categories/{created['id']}", json={"name": "Nuts and Dry Fruits"}).json()["category"]
        self.assertEqual(renamed["name"], "Nuts and Dry Fruits")

    def test_02_add_edit_price_history_stock_movements_and_archive_vs_delete(self):
        soon_exp = (date.today() + timedelta(days=10)).isoformat()
        # Add full product
        res = self.client.post("/api/products", json={
            "name": "Good Day Butter",
            "brand": "Britannia",
            "category": "Biscuits",
            "description": "Butter cookies 100g",
            "purchase_price": 16,
            "selling_price": 20,
            "current_stock": 25,
            "min_stock": 5,
            "unit": "packet",
            "barcode": "8901063141100",
            "supplier_name": "Metro Distributors",
            "expiry_date": soon_exp,
        })
        self.assertEqual(res.status_code, 200)
        pid = res.json()["product"]["id"]

        # Search by brand and barcode
        by_brand = self.client.get("/api/products?search=Britannia").json()["products"]
        self.assertTrue(any(p["id"] == pid for p in by_brand))
        by_bar = self.client.get("/api/products?search=8901063141100").json()["products"]
        self.assertEqual(len(by_bar), 1)

        # Edit price -> recorded in price_history
        self.client.put(f"/api/products/{pid}", json={"selling_price": 22, "purchase_price": 17})
        detail = self.client.get(f"/api/products/{pid}").json()
        self.assertEqual(len(detail["price_history"]), 1)
        self.assertEqual(detail["price_history"][0]["old_selling_price"], 20.0)
        self.assertEqual(detail["price_history"][0]["new_selling_price"], 22.0)

        # Stock reduce requires reason; add & reduce create stock_movements + duplicate check
        bad_red = self.client.post(f"/api/products/{pid}/stock", json={"movement_type": "reduce", "quantity": 2, "reason": ""})
        self.assertEqual(bad_red.status_code, 400)

        ok_red = self.client.post(f"/api/products/{pid}/stock", json={"movement_type": "reduce", "quantity": 5, "reason": "Damaged packet", "client_tx_id": "stk-dup-1"}).json()
        self.assertEqual(ok_red["new_stock"], 20.0)
        dup_red = self.client.post(f"/api/products/{pid}/stock", json={"movement_type": "reduce", "quantity": 5, "reason": "Damaged packet", "client_tx_id": "stk-dup-1"}).json()
        self.assertTrue(dup_red["duplicate"])

        # Unused product -> deleted permanently; product linked to sales -> archived instead of deleted!
        del_unused = self.client.delete(f"/api/products/{pid}?confirm=true").json()
        self.assertEqual(del_unused["action"], "deleted")

        # Sugar (id=2) has sales in seed data -> must be archived, not deleted!
        sugar = self.client.get("/api/products?search=Sugar").json()["products"][0]
        arch_res = self.client.delete(f"/api/products/{sugar['id']}?confirm=true").json()
        self.assertEqual(arch_res["action"], "archived")
        active_after = self.client.get("/api/products?search=Sugar").json()["products"]
        self.assertFalse(any(p["id"] == sugar["id"] for p in active_after))

    def test_03_bulk_csv_template_validation_and_commit(self):
        tpl = self.client.get("/api/products/template/csv")
        self.assertEqual(tpl.status_code, 200)
        self.assertIn("product_name,brand,category", tpl.text)

        csv_payload = (
            "product_name,brand,category,description,purchase_price,selling_price,stock_quantity,unit,minimum_stock,barcode,supplier_name,expiry_date\n"
            "Red Label 250g,Brooke Bond,Tea and Coffee,Strong tea,105,120,18,packet,5,8901030990011,Sharma Wholesale,\n"
            "Bad Row Zero Price,BrandX,Snacks,Invalid,5,0,10,packet,2,,,\n"
            "Red Label 250g,Brooke Bond,Tea and Coffee,Duplicate inside batch,105,120,10,packet,5,,,\n"
        )
        prev = self.client.post("/api/products/bulk/preview", json={"csv_text": csv_payload}).json()
        self.assertEqual(prev["valid_count"], 1)
        self.assertEqual(prev["error_count"], 2)

        comm = self.client.post("/api/products/bulk/commit", json={"rows": prev["valid_rows"], "confirmed": True}).json()
        self.assertEqual(comm["imported_count"], 1)

    def test_04_product_analysis_alerts_and_voice_commands(self):
        # Analysis across date ranges
        an = self.client.get("/api/products/analysis/report?range=30d&lang=en-IN").json()
        self.assertGreater(an["summary"]["total_products"], 0)
        self.assertIn("total_purchase_value", an["summary"])
        self.assertIn("total_potential_selling_value", an["summary"])
        self.assertGreater(len(an["category_performance"]), 0)
        self.assertGreater(len(an["recommendations"]), 0)

        # Alerts + mark reviewed
        al = self.client.get("/api/alerts").json()
        self.assertGreater(len(al["alerts"]), 0)
        first = al["alerts"][0]
        rev = self.client.post("/api/alerts/review", json={"product_id": first["product_id"], "alert_type": first["alert_type"]}).json()
        self.assertTrue(rev["reviewed"])

        # Voice queries from Section 5 & 6
        q1 = self.client.post("/api/ai/interpret", json={"text": "How many Parle-G packets are available?", "lang": "en-IN"}).json()
        self.assertEqual(q1["intent"], "CHECK_STOCK")
        self.assertIn("Parle-G Biscuit", q1["speech_text"])

        q2 = self.client.post("/api/ai/interpret", json={"text": "Show all products with low stock.", "lang": "en-IN"}).json()
        self.assertEqual(q2["intent"], "CHECK_STOCK")

        q3 = self.client.post("/api/ai/interpret", json={"text": "Add 30 more soap packets.", "lang": "en-IN"}).json()
        self.assertEqual(q3["status"], "confirm")
        self.assertEqual(q3["intent"], "UPDATE_STOCK")

        q4 = self.client.post("/api/ai/interpret", json={"text": "Change the selling price of tea to 12 rupees.", "lang": "en-IN"}).json()
        self.assertEqual(q4["status"], "confirm")
        self.assertEqual(q4["intent"], "UPDATE_PRODUCT")

        q5 = self.client.post("/api/ai/interpret", json={"text": "Add 20 kg rice at 55 rupees per kg.", "lang": "en-IN"}).json()
        self.assertEqual(q5["missing_field"], "product_action")


if __name__ == "__main__":
    unittest.main()
