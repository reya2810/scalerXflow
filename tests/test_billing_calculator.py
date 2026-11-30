import os
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db
from backend.auth import create_access_token
from backend.main import app


class SmartVoiceBillingCalculatorTests(unittest.TestCase):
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

    def test_01_two_product_voice_bill_and_four_product_voice_bill(self):
        # 1. "Ravi got 1 tea and 1 Parle-G." -> Tea Packets (20) + Parle-G Biscuit (10) = 30
        r1 = self.client.post("/api/ai/interpret", json={
            "text": "Ravi got 1 tea and 1 Parle-G.",
            "lang": "en-IN",
        }).json()
        self.assertEqual(r1["status"], "clarify")
        self.assertEqual(r1["missing_field"], "mode")
        self.assertEqual(r1["bill"]["grand_total"], 30.0)
        self.assertEqual(len(r1["bill"]["items"]), 2)
        self.assertIn("20", r1["itemized_speech_text"])
        self.assertIn("10", r1["itemized_speech_text"])

        # 2. "Give Ravi 2 soaps, 3 biscuits, 1 oil packet and 4 tea packets."
        # 2*35 + 3*10 + 1*145 + 4*20 = 70 + 30 + 145 + 80 = 325
        r2 = self.client.post("/api/ai/interpret", json={
            "text": "Give Ravi 2 soaps, 3 biscuits, 1 oil packet and 4 tea packets.",
            "lang": "en-IN",
        }).json()
        self.assertEqual(r2["bill"]["subtotal"], 325.0)
        self.assertEqual(len(r2["bill"]["items"]), 4)

    def test_02_voice_bill_editing_add_remove_qty_discount_partial_split(self):
        # Start with 2 tea (40) + 3 soap (105) = 145 cash
        r = self.client.post("/api/ai/interpret", json={
            "text": "Sell 2 tea packets and 3 soap packets.",
            "lang": "en-IN",
        }).json()
        self.assertEqual(r["status"], "confirm")
        self.assertEqual(r["bill"]["grand_total"], 145.0)
        pending = {"stage": "confirm", "structured_json": r["structured_json"]}

        # Add 2 sugar (2*45 = +90 -> 235)
        r_add = self.client.post("/api/ai/interpret", json={
            "text": "add 2 sugar",
            "lang": "en-IN",
            "pending": pending,
        }).json()
        self.assertEqual(r_add["bill"]["grand_total"], 235.0)
        pending["structured_json"] = r_add["structured_json"]

        # Remove soap (-105 -> 130)
        r_rem = self.client.post("/api/ai/interpret", json={
            "text": "remove soap",
            "lang": "en-IN",
            "pending": pending,
        }).json()
        self.assertEqual(r_rem["bill"]["grand_total"], 130.0)
        pending["structured_json"] = r_rem["structured_json"]

        # Change tea quantity to 5 (+60 -> 190)
        r_qty = self.client.post("/api/ai/interpret", json={
            "text": "change tea quantity to 5",
            "lang": "en-IN",
            "pending": pending,
        }).json()
        self.assertEqual(r_qty["bill"]["grand_total"], 190.0)
        pending["structured_json"] = r_qty["structured_json"]

        # Apply 15 rupees discount (190 - 15 = 175)
        r_disc = self.client.post("/api/ai/interpret", json={
            "text": "apply 15 rupees discount",
            "lang": "en-IN",
            "pending": pending,
        }).json()
        self.assertEqual(r_disc["bill"]["grand_total"], 175.0)
        pending["structured_json"] = r_disc["structured_json"]

        # Partial payment: paid 100 -> remaining 75
        pending["structured_json"]["customer"] = "Ravi"
        r_part = self.client.post("/api/ai/interpret", json={
            "text": "paid 100",
            "lang": "en-IN",
            "pending": pending,
        }).json()
        self.assertEqual(r_part["bill"]["amount_paid"], 100.0)
        self.assertEqual(r_part["bill"]["remaining_balance"], 75.0)

    def test_03_billing_calculate_endpoint_tax_split_and_price_auth(self):
        # Family staff cannot override product prices
        family_token = create_access_token({"id": 99, "username": "helper", "full_name": "Helper", "shop_name": "Shop", "role": "family"})
        r_forbid = self.client.post(
            "/api/billing/calculate",
            headers={"Authorization": f"Bearer {family_token}"},
            json={"items": [{"product": "Tea Packets", "quantity": 2, "unit_price": 5, "override_price": True}]},
        )
        self.assertEqual(r_forbid.status_code, 403)

        # Split payment + 5% tax calculation in integer paise
        calc = self.client.post("/api/billing/calculate", json={
            "items": [{"product": "Tea Packets", "quantity": 5}, {"product": "Sugar", "quantity": 2}],
            "discount": 10,
            "tax_percent": 5,
            "payment_mode": "split",
            "cash_paid": 100,
            "upi_paid": 50,
        }).json()
        # Subtotal: 5*20 + 2*45 = 190; Discount 10 -> 180; 5% tax -> 9; Grand Total = 189
        self.assertEqual(calc["subtotal"], 190.0)
        self.assertEqual(calc["tax_amount"], 9.0)
        self.assertEqual(calc["grand_total"], 189.0)
        self.assertEqual(calc["amount_paid"], 150.0)
        self.assertEqual(calc["remaining_balance"], 39.0)

    def test_04_multi_item_sale_persistence_stock_udhaar_and_reversal(self):
        dash_before = self.client.get("/api/dashboard").json()
        ravi_before = next(c["balance"] for c in dash_before["customers"] if c["name"] == "Ravi")
        tea_before = next(p["current_stock"] for p in dash_before["products"] if p["name"] == "Tea Packets")
        soap_before = next(p["current_stock"] for p in dash_before["products"] if p["name"] == "Bath Soap")

        # Execute multi-item partial payment bill: 2 Tea (40) + 2 Soap (70) = 110; paid 50; remaining 60 udhaar
        bill_payload = {
            "intent": "sale",
            "customer": "Ravi",
            "items": [
                {"product": "Tea Packets", "quantity": 2, "unit_price": 20, "total_price": 40},
                {"product": "Bath Soap", "quantity": 2, "unit_price": 35, "total_price": 70},
            ],
            "amount": 110,
            "grand_total": 110,
            "mode": "partial",
            "amount_paid": 50,
        }
        exec_res = self.client.post("/api/ai/execute", json={
            "structured_json": bill_payload,
            "confirmed": True,
            "client_tx_id": "bill-tx-multi-1",
            "lang": "en-IN",
        }).json()
        self.assertTrue(exec_res["ok"])
        sale_id = exec_res["result"]["sale"]["id"]
        self.assertEqual(exec_res["result"]["remaining_udhaar"], 60.0)

        dash_after = self.client.get("/api/dashboard").json()
        ravi_after = next(c["balance"] for c in dash_after["customers"] if c["name"] == "Ravi")
        tea_after = next(p["current_stock"] for p in dash_after["products"] if p["name"] == "Tea Packets")
        soap_after = next(p["current_stock"] for p in dash_after["products"] if p["name"] == "Bath Soap")

        self.assertEqual(ravi_after, ravi_before + 60.0)
        self.assertEqual(tea_after, tea_before - 2.0)
        self.assertEqual(soap_after, soap_before - 2.0)

        # Duplicate tx prevented
        dup_res = self.client.post("/api/ai/execute", json={
            "structured_json": bill_payload,
            "confirmed": True,
            "client_tx_id": "bill-tx-multi-1",
            "lang": "en-IN",
        }).json()
        self.assertTrue(dup_res["result"]["duplicate"])

        # Deleting the multi-item bill restores BOTH items' stock and reverses Ravi's udhaar!
        tok = self.client.post("/api/auth/login", json={"username": "shopkeeper", "password": "dukaan123"}).json()["access_token"]
        del_res = self.client.delete(
            f"/api/transactions/sales/{sale_id}?confirm=true",
            headers={"Authorization": f"Bearer {tok}"},
        )
        self.assertEqual(del_res.status_code, 200)

        dash_rev = self.client.get("/api/dashboard").json()
        self.assertEqual(next(c["balance"] for c in dash_rev["customers"] if c["name"] == "Ravi"), ravi_before)
        self.assertEqual(next(p["current_stock"] for p in dash_rev["products"] if p["name"] == "Tea Packets"), tea_before)
        self.assertEqual(next(p["current_stock"] for p in dash_rev["products"] if p["name"] == "Bath Soap"), soap_before)


if __name__ == "__main__":
    unittest.main()
