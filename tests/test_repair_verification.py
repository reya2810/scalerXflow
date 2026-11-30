import os
import tempfile
import unittest
from datetime import timedelta

from fastapi.testclient import TestClient

from backend import db
from backend.i18n import LANGUAGE_PACKS
from backend.main import app

ALL_22_CODES = [
    "as-IN", "bn-IN", "brx-IN", "doi-IN", "gu-IN", "hi-IN",
    "kn-IN", "ks-IN", "kok-IN", "mai-IN", "ml-IN", "mni-IN",
    "mr-IN", "ne-IN", "or-IN", "pa-IN", "sa-IN", "sat-IN",
    "sd-IN", "ta-IN", "te-IN", "ur-IN",
]


class CompleteRepairVerificationTests(unittest.TestCase):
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

    def _login(self, username, password):
        r = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(r.status_code, 200)
        return r.json()["access_token"]

    def test_01_tamil_sales_written_and_spoken_locked(self):
        # TEST 1: Select Tamil, ask for today's sales -> complete written & WAV spoken answer in Tamil
        r = self.client.post("/api/ai/interpret", json={
            "text": "How much did I sell today?",
            "lang": "ta-IN",
            "selected_language": "ta-IN",
            "response_language": "ta-IN",
            "speech_recognition_language": "ta-IN",
            "tts_language": "ta-IN",
            "conversation_id": "conv-t1",
            "request_id": "req-t1",
        })
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(d["selected_language"], "ta-IN")
        self.assertEqual(d["response_language"], "ta-IN")
        self.assertIn("ரூபாய்", d["speech_text"])
        self.assertNotIn("rupees", d["speech_text"].lower())

        tts = self.client.post("/api/voice/tts", json={
            "text": d["speech_text"],
            "lang_code": "ta-IN",
            "selected_language": "ta-IN",
            "response_language": "ta-IN",
            "tts_language": "ta-IN",
            "conversation_id": "conv-t1",
            "request_id": "req-t1",
        })
        self.assertEqual(tts.status_code, 200)
        self.assertEqual(tts.headers.get("X-TTS-Language"), "ta-IN")
        self.assertEqual(tts.content[:4], b"RIFF")

    def test_02_inventory_queries_and_archived_exclusion(self):
        # TEST 2 & Req 4: Parle-G stock, price, count, out of stock, all products, recent, inventory value
        prods = self.client.get("/api/products").json()["products"]
        parle = next(p for p in prods if "Parle-G" in p["name"])

        r_stock = self.client.post("/api/ai/interpret", json={"text": "How many Parle-G packets are available?", "lang": "en-IN"}).json()
        self.assertEqual(r_stock["status"], "answer")
        self.assertEqual(r_stock["data"]["current_stock"], parle["current_stock"])

        for q, exp_intent in [
            ("How many products are in my shop?", "PRODUCT_COUNT"),
            ("What is the price of Parle-G?", "PRODUCT_PRICE"),
            ("Which products are out of stock?", "OUT_OF_STOCK"),
            ("Show all products in my shop.", "LIST_PRODUCTS"),
            ("Which products were added recently?", "RECENT_PRODUCTS"),
            ("What is the total inventory value?", "INVENTORY_VALUE"),
        ]:
            ans = self.client.post("/api/ai/interpret", json={"text": q, "lang": "en-IN"}).json()
            self.assertEqual(ans["status"], "answer", f"Failed on `{q}`: {ans}")
            self.assertEqual(ans["intent"], exp_intent)

        # Verify archived products are excluded from product matching
        with db.transaction(self.db_path) as conn:
            conn.execute(
                "INSERT INTO products (shop_id, name, aliases_json, unit, purchase_price, selling_price, current_stock, min_stock, updated_at, archived_at) VALUES (1, 'Archived Soda', '[\"archivedsoda\"]', 'bottle', 10, 20, 5, 2, '2026-01-01', '2026-01-02')"
            )
        r_arch = self.client.post("/api/ai/interpret", json={"text": "Sell 1 Archived Soda", "lang": "en-IN"}).json()
        # Should NOT resolve archived product from DB with ₹20 price
        self.assertNotEqual(r_arch.get("unit_price"), 20.0)

    def test_03_period_sales_monthly_weekly_yesterday_and_expenses(self):
        # TEST 3 & Req 5: Seed a sale for yesterday and check yesterday vs weekly vs monthly delta accurately
        before_y = self.client.post("/api/ai/interpret", json={"text": "What were yesterday's sales?", "lang": "en-IN"}).json()
        before_total = before_y["data"]["yesterday_sales"]
        before_count = before_y["data"]["yesterday_sales_count"]

        yest = (db.shop_today() - timedelta(days=1)).isoformat()
        res_y = self.client.post("/api/ai/execute", json={
            "confirmed": True,
            "client_tx_id": "tx-yest-sale-1",
            "structured_json": {
                "intent": "sale",
                "item": "Tea Packets",
                "qty": 3,
                "amount": 60,
                "mode": "cash",
                "date": yest,
            },
        })
        self.assertEqual(res_y.status_code, 200)

        m_ans = self.client.post("/api/ai/interpret", json={"text": "What are my monthly sales?", "lang": "en-IN"}).json()
        self.assertEqual(m_ans["intent"], "MONTHLY_SALES")
        self.assertGreaterEqual(m_ans["data"]["monthly_sales"], 60.0)
        self.assertIn(db.shop_today().isoformat()[:7], m_ans["speech_text"])

        w_ans = self.client.post("/api/ai/interpret", json={"text": "What are my weekly sales?", "lang": "en-IN"}).json()
        self.assertEqual(w_ans["intent"], "WEEKLY_SALES")
        self.assertGreaterEqual(w_ans["data"]["weekly_sales"], 60.0)

        y_ans = self.client.post("/api/ai/interpret", json={"text": "What were yesterday's sales?", "lang": "en-IN"}).json()
        self.assertEqual(y_ans["intent"], "YESTERDAY_SALES")
        self.assertAlmostEqual(y_ans["data"]["yesterday_sales"], before_total + 60.0, places=2)
        self.assertEqual(y_ans["data"]["yesterday_sales_count"], before_count + 1)
        expected_str = f"{y_ans['data']['yesterday_sales']:g}"
        self.assertIn(expected_str, y_ans["speech_text"])

        for q, intent_name in [
            ("What are total expenses today?", "EXPENSES_SUMMARY"),
            ("How much payments received today?", "PAYMENTS_RECEIVED_SUMMARY"),
            ("Show supplier payments today.", "SUPPLIER_PAYMENTS_SUMMARY"),
        ]:
            r = self.client.post("/api/ai/interpret", json={"text": q, "lang": "en-IN"}).json()
            self.assertEqual(r["intent"], intent_name)

    def test_04_05_06_07_language_lock_switch_and_replay_modes(self):
        # TEST 4: Tamil follow-up preserves Tamil
        r1 = self.client.post("/api/ai/interpret", json={
            "text": "Ravi took 2 tea packets for 40 rupees on udhaar.",
            "selected_language": "ta-IN",
            "conversation_id": "conv-multi",
            "request_id": "req-m1",
        }).json()
        self.assertEqual(r1["response_language"], "ta-IN")
        self.assertIn("ரூபாய்", r1["speech_text"])

        r2 = self.client.post("/api/ai/interpret", json={
            "text": "What was my profit today?",
            "selected_language": "ta-IN",
            "conversation_id": "conv-multi",
            "request_id": "req-m2",
        }).json()
        self.assertEqual(r2["response_language"], "ta-IN")
        self.assertIn("ரூபாய்", r2["speech_text"])

        # Mismatched language request blocked cleanly (HTTP 400 + logged)
        bad_lang = self.client.post("/api/voice/tts", json={
            "text": "Hello",
            "lang_code": "en-IN",
            "selected_language": "ta-IN",
            "response_language": "en-IN",
            "tts_language": "en-IN",
            "request_id": "req-mismatch-1",
        })
        self.assertEqual(bad_lang.status_code, 400)

        # TEST 5: Switch Tamil -> Bengali
        bn = self.client.post("/api/ai/interpret", json={
            "text": "How much did I sell today?",
            "selected_language": "bn-IN",
            "conversation_id": "conv-multi",
            "request_id": "req-bn1",
        }).json()
        self.assertEqual(bn["response_language"], "bn-IN")
        self.assertIn("টাকা", bn["speech_text"])

        # TEST 6 & 7: Replay original Tamil + translate replay into Bengali preserving numbers/names
        ta_orig_tts = self.client.post("/api/voice/tts", json={
            "text": r1["speech_text"],
            "lang_code": "ta-IN",
            "selected_language": "ta-IN",
            "response_language": "ta-IN",
            "tts_language": "ta-IN",
        })
        self.assertEqual(ta_orig_tts.status_code, 200)

        tr_bn = self.client.post("/api/ai/translate_replay", json={
            "text": r1["speech_text"],
            "source_lang": "ta-IN",
            "target_lang": "bn-IN",
            "replay_meta": r1["replay_meta"],
        }).json()
        self.assertEqual(tr_bn["target_lang"], "bn-IN")
        self.assertIn("টাকা", tr_bn["translated_text"])
        self.assertIn("40", tr_bn["translated_text"])

        bn_tts = self.client.post("/api/voice/tts", json={
            "text": tr_bn["translated_text"],
            "lang_code": "bn-IN",
            "selected_language": "bn-IN",
            "response_language": "bn-IN",
            "tts_language": "bn-IN",
        })
        self.assertEqual(bn_tts.status_code, 200)
        self.assertEqual(bn_tts.content[:4], b"RIFF")

    def test_08_09_failed_db_error_reporting_and_admin_diagnostics(self):
        # TEST 8: Simulate DB failure -> explicit error response, never invents data
        bad_db = os.path.join(tempfile.gettempdir(), "nonexistent_dukaan_dir_xyz", "missing.db")
        old_db = os.environ["DUKAAN_DB_PATH"]
        os.environ["DUKAAN_DB_PATH"] = bad_db
        try:
            err_res = self.client.post("/api/ai/interpret", json={
                "text": "How much did I sell today?",
                "selected_language": "ta-IN",
                "request_id": "req-db-fail-1",
            }).json()
            self.assertEqual(err_res["status"], "error")
            self.assertTrue(err_res["error"])
            self.assertEqual(err_res["response_language"], "ta-IN")
        finally:
            os.environ["DUKAAN_DB_PATH"] = old_db

        # TEST 9: Client error telemetry + Admin-only Diagnostics endpoint (403 non-admin, 200 admin, no PII/secrets)
        log_res = self.client.post("/api/diagnostics/log", json={
            "request_id": "req-audio-int-1",
            "endpoint": "/api/voice/tts",
            "error_category": "audio_playback_interrupted",
            "http_status": 0,
            "language": "ta-IN",
            "recovery_status": "retry_offered",
        })
        self.assertEqual(log_res.status_code, 200)

        shop_tok = self._login("shopkeeper", "dukaan123")
        r_forbid = self.client.get("/api/admin/diagnostics", headers={"Authorization": f"Bearer {shop_tok}"})
        self.assertEqual(r_forbid.status_code, 403)

        admin_tok = self._login("admin", "admin123")
        diag = self.client.get("/api/admin/diagnostics", headers={"Authorization": f"Bearer {admin_tok}"})
        self.assertEqual(diag.status_code, 200)
        payload = diag.json()
        self.assertTrue(payload["database_status"]["connected"])
        self.assertEqual(payload["database_status"]["product_fetching"], "ok")
        self.assertEqual(payload["database_status"]["sales_fetching"], "ok")
        self.assertEqual(payload["database_status"]["customer_fetching"], "ok")
        self.assertGreater(len(payload["error_logs"]), 0)
        self.assertNotIn("GEMINI_API_KEY", str(payload))
        self.assertNotIn("password_hash", str(payload))

    def test_10_all_22_languages_individually_ai_and_tts(self):
        # TEST 10: Test all 22 languages individually for capabilities, AI response language & TTS WAV support
        caps = self.client.get("/api/languages/capabilities").json()["languages"]
        self.assertEqual({c["code"] for c in caps}, set(ALL_22_CODES))

        for code in ALL_22_CODES:
            ai = self.client.post("/api/ai/interpret", json={
                "text": "How much did I sell today?",
                "selected_language": code,
                "request_id": f"req-all22-{code}",
            })
            self.assertEqual(ai.status_code, 200)
            body = ai.json()
            self.assertEqual(body["response_language"], code)
            self.assertIn(LANGUAGE_PACKS[code]["currency"], body["speech_text"])

            tts = self.client.post("/api/voice/tts", json={
                "text": body["speech_text"],
                "lang_code": code,
                "selected_language": code,
                "response_language": code,
                "tts_language": code,
            })
            self.assertEqual(tts.status_code, 200, f"TTS failed for {code}")
            self.assertEqual(tts.content[:4], b"RIFF")

    def test_11_reply_matches_given_input_language(self):
        # Even when UI selected_language is default en-IN, giving a command in an Indian language
        # must auto-detect that language, reply in that exact language, and generate TTS WAV in it.
        samples = [
            ("hi-IN", "आज की बिक्री बताओ", "DAILY_SUMMARY"),
            ("ta-IN", "இன்றைய விற்பனை எவ்வளவு?", "DAILY_SUMMARY"),
            ("bn-IN", "আজ কত বিক্রি হয়েছে?", "DAILY_SUMMARY"),
            ("te-IN", "నేటి అమ్మకాలు ఎంత?", "DAILY_SUMMARY"),
            ("kn-IN", "ಇಂದಿನ ಮಾರಾಟ ಎಷ್ಟು?", "DAILY_SUMMARY"),
            ("ml-IN", "ഇന്നത്തെ വിൽപ്പന എത്ര?", "DAILY_SUMMARY"),
            ("gu-IN", "આજનું વેચાણ કેટલું?", "DAILY_SUMMARY"),
            ("pa-IN", "ਅੱਜ ਦੀ ਵਿਕਰੀ ਦੱਸੋ", "DAILY_SUMMARY"),
            ("or-IN", "ଆଜିର ବିକ୍ରି କେତେ?", "DAILY_SUMMARY"),
            ("mr-IN", "आजची विक्री किती झाली?", "DAILY_SUMMARY"),
            ("ur-IN", "آج کی فروخت کتنی ہے؟", "DAILY_SUMMARY"),
            ("as-IN", "আজিৰ বিক্ৰী কিমান?", "DAILY_SUMMARY"),
            ("ne-IN", "आजको बिक्री कति छ?", "DAILY_SUMMARY"),
        ]
        for expected_lang, prompt, expected_intent in samples:
            r = self.client.post("/api/ai/interpret", json={
                "text": prompt,
                "selected_language": "en-IN",
                "response_language": "en-IN",
                "request_id": f"req-autodetect-{expected_lang}",
            })
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertEqual(body["language"], expected_lang, f"Wrong reply language for {prompt}: {body}")
            self.assertEqual(body["response_language"], expected_lang)
            self.assertTrue(body["auto_switched_language"])
            self.assertEqual(body["intent"], expected_intent, f"Intent failed for {expected_lang}: {body}")
            self.assertIn(LANGUAGE_PACKS[expected_lang]["currency"], body["speech_text"])

        # Same-script regional selection must be preserved (mr-IN selected + Marathi stays mr-IN)
        r_mr = self.client.post("/api/ai/interpret", json={
            "text": "रवि ने 2 चाय ली",
            "selected_language": "mr-IN",
            "response_language": "mr-IN",
        })
        self.assertEqual(r_mr.status_code, 200)
        self.assertEqual(r_mr.json()["response_language"], "mr-IN")

        # Tamil selected + English query still stays locked in Tamil
        r_ta = self.client.post("/api/ai/interpret", json={
            "text": "How much did I sell today?",
            "selected_language": "ta-IN",
            "response_language": "ta-IN",
        })
        self.assertEqual(r_ta.status_code, 200)
        self.assertEqual(r_ta.json()["response_language"], "ta-IN")


if __name__ == "__main__":
    unittest.main()
