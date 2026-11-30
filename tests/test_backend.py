import os
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db  # noqa: E402
from backend.main import app  # noqa: E402


class DukaanDostFullStackTests(unittest.TestCase):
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

    def _login(self, username: str, password: str) -> str:
        r = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["access_token"]

    def test_01_static_frontend_and_dashboard(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("Dukaan Dost", r.text)

        dash = self.client.get("/api/dashboard").json()
        self.assertGreater(dash["summary"]["total_sales"], 0)
        self.assertGreater(dash["summary"]["low_stock_count"], 0)
        self.assertGreaterEqual(len(dash["daily_trend"]), 2)

    def test_02_voice_to_sql_confirmation_flow(self):
        # Step 1: Interpret natural sale command
        r1 = self.client.post("/api/ai/interpret", json={
            "text": "Ravi took two tea packets for 40 rupees on udhaar.",
            "lang": "en-IN",
        })
        self.assertEqual(r1.status_code, 200)
        body1 = r1.json()
        self.assertEqual(body1["status"], "confirm")
        self.assertTrue(body1["requires_confirmation"])
        self.assertEqual(body1["structured_json"]["customer"], "Ravi")
        self.assertEqual(body1["structured_json"]["qty"], 2)
        self.assertEqual(body1["structured_json"]["amount"], 40)
        self.assertEqual(body1["structured_json"]["mode"], "udhaar")

        # Step 2: Reject unconfirmed execution
        r_unconf = self.client.post("/api/ai/execute", json={
            "structured_json": body1["structured_json"],
            "confirmed": False,
        })
        self.assertEqual(r_unconf.status_code, 400)

        # Step 3: Execute after confirmation
        r_exec = self.client.post("/api/ai/execute", json={
            "structured_json": body1["structured_json"],
            "confirmed": True,
            "client_tx_id": "test-tx-ravi-1",
        })
        self.assertEqual(r_exec.status_code, 200)
        self.assertTrue(r_exec.json()["ok"])

        # Step 4: Duplicate offline sync prevention via client_tx_id
        r_dup = self.client.post("/api/sync", json={
            "confirmed": True,
            "items": [{"client_tx_id": "test-tx-ravi-1", "structured_json": body1["structured_json"]}],
        })
        self.assertEqual(r_dup.status_code, 200)
        self.assertTrue(r_dup.json()["synced"][0]["duplicate"])

    def test_03_all_nl_queries_and_commands(self):
        queries = [
            ("Add 20 packets of biscuits to stock.", "confirm", "stock_delivery"),
            ("Ravi paid 100 rupees against his credit.", "confirm", "customer_payment"),
            ("I paid 2000 rupees to my supplier.", "confirm", "supplier_payment"),
            ("Today I spent 150 rupees for transportation.", "confirm", "expense"),
            ("Only five oil packets are left.", "answer", None),
            ("How much did I sell today?", "answer", None),
            ("What was my profit today?", "answer", None),
            ("Which product sold the most?", "answer", None),
            ("Which products are running low?", "answer", None),
            ("Who owes me money?", "answer", None),
            ("Compare today's sales with yesterday's sales.", "answer", None),
        ]
        for text, expected_status, expected_intent in queries:
            res = self.client.post("/api/ai/interpret", json={"text": text, "lang": "en-IN"}).json()
            self.assertEqual(res["status"], expected_status, f"Failed on: {text} -> {res}")
            if expected_intent:
                self.assertEqual(res["structured_json"]["intent"], expected_intent)

    def test_04_transactions_where_delete_and_admin_alter(self):
        shop_token = self._login("shopkeeper", "dukaan123")
        admin_token = self._login("admin", "admin123")

        # Non-admin blocked from ALTER
        r_forbid = self.client.post(
            "/api/admin/migrate",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"table_name": "products", "column_name": "gst_rate", "column_type": "REAL"},
        )
        self.assertEqual(r_forbid.status_code, 403)

        # Admin allowed controlled ALTER
        r_alter = self.client.post(
            "/api/admin/migrate",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"table_name": "products", "column_name": "gst_rate", "column_type": "REAL"},
        )
        self.assertEqual(r_alter.status_code, 200, r_alter.text)
        self.assertTrue(r_alter.json()["applied"])

        # Filter transactions via WHERE & ORDER BY
        txs = self.client.get("/api/transactions?tx_type=sale&order_by=amount_desc").json()["transactions"]
        self.assertGreater(len(txs), 0)
        sale_id = txs[0]["id"]

        # Unconfirmed DELETE rejected
        r_del_no = self.client.delete(
            f"/api/transactions/sales/{sale_id}?confirm=false",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        self.assertEqual(r_del_no.status_code, 400)

        # Confirmed DELETE succeeds and logs audit
        r_del_ok = self.client.delete(
            f"/api/transactions/sales/{sale_id}?confirm=true",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        self.assertEqual(r_del_ok.status_code, 200)

        audit = self.client.get("/api/admin/audit", headers={"Authorization": f"Bearer {admin_token}"}).json()["audit_log"]
        ops = {a["operation"] for a in audit}
        self.assertIn("ALTER", ops)
        self.assertIn("DELETE", ops)

    def test_05_websocket_voice(self):
        with self.client.websocket_connect("/ws/voice") as ws:
            ws.send_json({"type": "interpret", "text": "What was my profit today?", "lang": "en-IN"})
            msg = ws.receive_json()
            self.assertEqual(msg["type"], "interpret_result")
            self.assertEqual(msg["status"], "answer")
            self.assertIn("profit", msg["speech_text"].lower())


if __name__ == "__main__":
    unittest.main()
