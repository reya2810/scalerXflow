import os
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db
from backend.main import app

ALL_22_CODES = [
    "as-IN", "bn-IN", "brx-IN", "doi-IN", "gu-IN", "hi-IN",
    "kn-IN", "ks-IN", "kok-IN", "mai-IN", "ml-IN", "mni-IN",
    "mr-IN", "ne-IN", "or-IN", "pa-IN", "sa-IN", "sat-IN",
    "sd-IN", "ta-IN", "te-IN", "ur-IN",
]


class UpgradeAcceptanceTests(unittest.TestCase):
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

    def test_01_change_hindi_to_tamil_and_ask_question(self):
        sw = self.client.post("/api/ai/interpret", json={"text": "Change language to Tamil", "lang": "hi-IN"}).json()
        self.assertEqual(sw["intent"], "CHANGE_LANGUAGE")
        self.assertEqual(sw["target_language"], "ta-IN")

        ans = self.client.post("/api/ai/interpret", json={"text": "How much did I sell today?", "lang": "ta-IN"}).json()
        self.assertEqual(ans["language"], "ta-IN")
        self.assertIn("ரூபாய்", ans["speech_text"])
        self.assertNotIn("rupees", ans["speech_text"].lower())

    def test_02_replay_tamil_response_in_bengali(self):
        ta_conf = self.client.post("/api/ai/interpret", json={
            "text": "Ravi took two tea packets for 40 rupees on udhaar.",
            "lang": "ta-IN",
        }).json()
        self.assertEqual(ta_conf["status"], "confirm")
        self.assertIn("ரூபாய்", ta_conf["speech_text"])

        tr = self.client.post("/api/ai/translate_replay", json={
            "text": ta_conf["speech_text"],
            "source_lang": "ta-IN",
            "target_lang": "bn-IN",
            "replay_meta": ta_conf["replay_meta"],
        }).json()
        self.assertEqual(tr["target_lang"], "bn-IN")
        self.assertIn("টাকা", tr["translated_text"])
        self.assertIn("Ravi", tr["translated_text"])
        self.assertIn("40", tr["translated_text"])

    def test_03_voice_add_new_product_and_followup_price(self):
        # Complete one-shot voice add new product ("Chips")
        r1 = self.client.post("/api/ai/interpret", json={
            "text": "Add Masala Chips, selling price 20 rupees, stock 40 packets.",
            "lang": "en-IN",
        }).json()
        self.assertEqual(r1["status"], "confirm")
        self.assertEqual(r1["intent"], "ADD_PRODUCT")

        ex1 = self.client.post("/api/ai/execute", json={
            "structured_json": r1["structured_json"],
            "confirmed": True,
            "client_tx_id": "add-chips-1",
            "lang": "en-IN",
        }).json()
        self.assertTrue(ex1["ok"])
        self.assertEqual(ex1["result"]["product"]["selling_price"], 20.0)
        self.assertEqual(ex1["result"]["product"]["current_stock"], 40.0)

        # Incomplete follow-up ("Add 10 Kurkure packets." -> asks price -> "Five rupees.")
        r2 = self.client.post("/api/ai/interpret", json={"text": "Add 10 Kurkure packets.", "lang": "en-IN"}).json()
        self.assertEqual(r2["status"], "clarify")
        self.assertEqual(r2["missing_field"], "selling_price")

        r3 = self.client.post("/api/ai/interpret", json={
            "text": "Five rupees.",
            "lang": "en-IN",
            "pending": {"stage": "clarify", "missing_field": "selling_price", "structured_json": r2["structured_json"]},
        }).json()
        self.assertEqual(r3["status"], "confirm")
        self.assertEqual(r3["structured_json"]["selling_price"], 5.0)
        self.assertEqual(r3["structured_json"]["opening_stock"], 10.0)

    def test_04_manual_add_product_with_barcode_and_image(self):
        res = self.client.post("/api/products", json={
            "name": "Hair Oil 100ml",
            "category": "Personal Care",
            "unit": "bottle",
            "purchase_price": 70,
            "selling_price": 90,
            "current_stock": 15,
            "min_stock": 4,
            "barcode": "8901112223334",
            "image_data": "data:image/png;base64,iVBORw0KGgo=",
        })
        self.assertEqual(res.status_code, 200)
        prod = res.json()["product"]
        self.assertEqual(prod["barcode"], "8901112223334")
        self.assertEqual(prod["selling_price"], 90.0)

    def test_05_update_price_add_stock_post_save_followup_and_stock_query(self):
        # 5. Update price
        up = self.client.post("/api/ai/interpret", json={"text": "Change tea price to 12 rupees.", "lang": "en-IN"}).json()
        self.assertEqual(up["intent"], "UPDATE_PRODUCT")
        self.client.post("/api/ai/execute", json={"structured_json": up["structured_json"], "confirmed": True, "lang": "en-IN"})

        # 6. Add stock + post-save follow-up ("Actually make it 10.")
        st = self.client.post("/api/ai/interpret", json={"text": "Add 15 more soap packets to stock.", "lang": "en-IN"}).json()
        self.assertEqual(st["intent"], "UPDATE_STOCK")
        saved = self.client.post("/api/ai/execute", json={"structured_json": st["structured_json"], "confirmed": True, "lang": "en-IN"}).json()

        fu = self.client.post("/api/ai/interpret", json={
            "text": "Actually make it 10.",
            "lang": "en-IN",
            "last_saved": saved["last_saved"],
        }).json()
        self.assertEqual(fu["status"], "confirm")
        self.assertEqual(fu["intent"], "UPDATE_STOCK")

        # 7. Check product stock & customer balance & business analysis
        chk = self.client.post("/api/ai/interpret", json={"text": "How much Parle-G is left?", "lang": "en-IN"}).json()
        self.assertEqual(chk["intent"], "CHECK_STOCK")
        self.assertIn("Parle-G Biscuit", chk["speech_text"])

        bal = self.client.post("/api/ai/interpret", json={"text": "How much does Ravi owe?", "lang": "en-IN"}).json()
        self.assertEqual(bal["intent"], "CHECK_CUSTOMER_BALANCE")
        self.assertIn("Ravi", bal["speech_text"])

        an = self.client.post("/api/ai/interpret", json={"text": "Give me business analysis", "lang": "en-IN"}).json()
        self.assertEqual(an["intent"], "BUSINESS_ANALYSIS")

    def test_06_multiprod_sale_qty_correction_and_ambiguous_product(self):
        # 8. "Ravi bought one tea and one Parle-G." (Tea was updated to 12, Parle-G is 10 -> total 22)
        m = self.client.post("/api/ai/interpret", json={"text": "Ravi bought one tea and one Parle-G.", "lang": "en-IN"}).json()
        self.assertEqual(m["bill"]["grand_total"], 22.0)

        # 9. Correct quantity without repeating full command
        c = self.client.post("/api/ai/interpret", json={
            "text": "change tea quantity to 3",
            "lang": "en-IN",
            "pending": {"stage": "confirm", "structured_json": m["structured_json"]},
        }).json()
        # 3*12 + 1*10 = 46
        self.assertEqual(c["bill"]["grand_total"], 46.0)

        # 10. Ambiguous product ("oil" now matches both Cooking Oil and Hair Oil 100ml!)
        amb = self.client.post("/api/ai/interpret", json={"text": "Sell 2 oil", "lang": "en-IN"}).json()
        self.assertEqual(amb["status"], "disambiguate")
        self.assertGreaterEqual(len(amb["candidates"]), 2)
        self.assertIn("oil", amb["speech_text"].lower())

    def test_07_all_22_language_capabilities_and_offline_sync(self):
        caps = self.client.get("/api/languages/capabilities").json()
        codes = {l["code"] for l in caps["languages"]}
        self.assertEqual(codes, set(ALL_22_CODES))
        for l in caps["languages"]:
            self.assertIn("stt_provider", l)
            self.assertIn("tts_provider", l)
            self.assertIn("recognition_test_status", l)
            self.assertIn("voice_quality_test_status", l)


if __name__ == "__main__":
    unittest.main()
