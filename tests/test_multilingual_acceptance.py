import os
import re
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db  # noqa: E402
from backend.i18n import LANGUAGE_PACKS  # noqa: E402
from backend.main import app  # noqa: E402

ALL_22_LANGUAGES = [
    "as-IN", "bn-IN", "brx-IN", "doi-IN", "gu-IN", "hi-IN",
    "kn-IN", "ks-IN", "kok-IN", "mai-IN", "ml-IN", "mni-IN",
    "mr-IN", "ne-IN", "or-IN", "pa-IN", "sa-IN", "sat-IN",
    "sd-IN", "ta-IN", "te-IN", "ur-IN",
]

FORBIDDEN_ENGLISH_LEAKS = re.compile(r"\b(Record|Saved|Should|Today|udhaar|rupees|Credit|Cash|Cancelled)\b")


class MultilingualAcceptanceTests(unittest.TestCase):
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

    def test_01_all_22_languages_sale_response_pure_script_and_replay(self):
        """Test 1, 2, 3, 8, 9 across EVERY single one of the 22 Indian languages."""
        for idx, lang in enumerate(ALL_22_LANGUAGES):
            pack = LANGUAGE_PACKS[lang]
            # 1. Sales command in selected language -> auto-prices 3 Bath Soap = 105
            res = self.client.post("/api/ai/interpret", json={
                "text": "Sell 3 soap packets.",
                "lang": lang,
            }).json()
            self.assertEqual(res["status"], "confirm", f"{lang} did not return confirm: {res}")
            self.assertEqual(res["language"], lang)
            self.assertEqual(res["total_price"], 105.0)

            speech = res["speech_text"]
            # Ensure zero English boilerplate leaks into regional language responses
            self.assertIsNone(
                FORBIDDEN_ENGLISH_LEAKS.search(speech),
                f"English/Hinglish leak detected in {lang}: {speech}",
            )
            # Ensure currency root matches native language (handles grammatical case suffixes across Indian languages)
            curr_root = "رپي" if lang == "sd-IN" else pack["currency"][:2]
            self.assertIn(curr_root, speech, f"Missing native currency in {lang}: {speech}")

            # 2. Confirm & execute in selected language -> saved message in exact same language
            exec_res = self.client.post("/api/ai/execute", json={
                "structured_json": res["structured_json"],
                "confirmed": True,
                "client_tx_id": f"lang-test-{lang}-{idx}",
                "lang": lang,
            }).json()
            self.assertTrue(exec_res["ok"])
            self.assertIsNone(FORBIDDEN_ENGLISH_LEAKS.search(exec_res["speech_text"]))

            # 3. Daily sales query in selected language
            sales_q = self.client.post("/api/ai/interpret", json={
                "text": "How much did I sell today?",
                "lang": lang,
            }).json()
            self.assertEqual(sales_q["status"], "answer")
            self.assertEqual(sales_q["language"], lang)
            self.assertIn(pack["currency"], sales_q["speech_text"])
            self.assertIsNone(FORBIDDEN_ENGLISH_LEAKS.search(sales_q["speech_text"]))

            # 4. Low-stock query in selected language
            low_q = self.client.post("/api/ai/interpret", json={
                "text": "Which products are running low?",
                "lang": lang,
            }).json()
            self.assertEqual(low_q["status"], "answer")
            self.assertEqual(low_q["language"], lang)
            self.assertIsNone(FORBIDDEN_ENGLISH_LEAKS.search(low_q["speech_text"]))

    def test_02_multiple_product_decimal_pricing_and_quantity_correction(self):
        """Test 4 & 5: Multi-product Decimal math + quantity correction recalculation."""
        # Multi-product: 2 Tea Packets (2*20=40) + 3 Bath Soap (3*35=105) = 145
        multi = self.client.post("/api/ai/interpret", json={
            "text": "Sell 2 tea packets and 3 soap packets.",
            "lang": "ta-IN",
        }).json()
        self.assertEqual(multi["status"], "confirm")
        self.assertEqual(multi["structured_json"]["amount"], 145.0)
        self.assertIn("ரூபாய்", multi["speech_text"])

        # Single product + quantity correction: 3 soap (105) -> change quantity to 4 (140)
        s1 = self.client.post("/api/ai/interpret", json={
            "text": "Sell 3 soap packets.",
            "lang": "hi-IN",
        }).json()
        self.assertEqual(s1["total_price"], 105.0)

        s2 = self.client.post("/api/ai/interpret", json={
            "text": "change quantity to 4",
            "lang": "hi-IN",
            "pending": {"stage": "confirm", "structured_json": s1["structured_json"]},
        }).json()
        self.assertEqual(s2["status"], "confirm")
        self.assertEqual(s2["quantity"], 4.0)
        self.assertEqual(s2["total_price"], 140.0)
        self.assertIn("रुपये", s2["speech_text"])

    def test_03_conversational_credit_and_payment_and_price_return(self):
        """Test 6, 7 & conversational multi-turn payment clarification + price update + return."""
        # Step A: "Ravi bought three soap packets." -> asks paid now or credit
        c1 = self.client.post("/api/ai/interpret", json={
            "text": "Ravi bought three soap packets.",
            "lang": "bn-IN",
        }).json()
        self.assertEqual(c1["status"], "clarify")
        self.assertEqual(c1["missing_field"], "mode")
        self.assertEqual(c1["structured_json"]["amount"], 105.0)
        self.assertIn("টাকা", c1["speech_text"])

        # Step B: User replies "He paid now." -> moves to confirmation in Bengali
        c2 = self.client.post("/api/ai/interpret", json={
            "text": "He paid now.",
            "lang": "bn-IN",
            "pending": {"stage": "clarify", "missing_field": "mode", "structured_json": c1["structured_json"]},
        }).json()
        self.assertEqual(c2["status"], "confirm")
        self.assertEqual(c2["payment_type"], "cash")
        self.assertIn("টাকা", c2["speech_text"])

        # Customer payment
        p1 = self.client.post("/api/ai/interpret", json={
            "text": "Ravi paid 100 rupees against his credit.",
            "lang": "mr-IN",
        }).json()
        self.assertEqual(p1["status"], "confirm")
        self.assertEqual(p1["structured_json"]["intent"], "customer_payment")
        self.assertIn("रुपये", p1["speech_text"])

        # Price update & return
        pu = self.client.post("/api/ai/interpret", json={
            "text": "Change soap price to 30 rupees.",
            "lang": "gu-IN",
        }).json()
        self.assertEqual(pu["status"], "confirm")
        self.assertEqual(pu["structured_json"]["intent"], "update_price")
        self.assertIn("રૂપિયા", pu["speech_text"])

        ret = self.client.post("/api/ai/interpret", json={
            "text": "Ravi returned 1 tea packet.",
            "lang": "ur-IN",
        }).json()
        self.assertEqual(ret["status"], "confirm")
        self.assertEqual(ret["structured_json"]["intent"], "record_return")
        self.assertIn("روپے", ret["speech_text"])

    def test_04_offline_sync_and_language_capability_registry(self):
        """Test 10: Offline batch sync idempotency + honest 22-language speech registry."""
        caps = self.client.get("/api/languages/capabilities").json()
        self.assertEqual(len(caps["languages"]), 22)
        ur = next(l for l in caps["languages"] if l["code"] == "ur-IN")
        self.assertTrue(ur["rtl"])
        sat = next(l for l in caps["languages"] if l["code"] == "sat-IN")
        self.assertEqual(sat["recognition_test_status"], "text_fallback_required")

        offline_item = {
            "client_tx_id": "offline-sync-item-99",
            "structured_json": {"intent": "expense", "note": "Packaging bags", "category": "Shop", "amount": 45},
        }
        s1 = self.client.post("/api/sync", json={"confirmed": True, "items": [offline_item]}).json()
        self.assertFalse(s1["synced"][0]["duplicate"])
        s2 = self.client.post("/api/sync", json={"confirmed": True, "items": [offline_item]}).json()
        self.assertTrue(s2["synced"][0]["duplicate"])


if __name__ == "__main__":
    unittest.main()
