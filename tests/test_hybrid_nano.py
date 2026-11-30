import os
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db
from backend.main import app


class HybridNanoAcceptanceTests(unittest.TestCase):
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

    def test_01_ai_status_endpoint_and_no_fake_nano_key(self):
        res = self.client.get("/api/ai/status")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("gemini_cloud_configured", data)
        self.assertIsInstance(data["gemini_cloud_configured"], bool)
        self.assertEqual(data["hybrid_architecture"], "android_aicore_nano + cloud_gemini_fallback")

        # Verify no API key is leaked in frontend JS modules
        root = os.path.dirname(os.path.dirname(__file__))
        with open(os.path.join(root, "js", "hybrid_ai.js"), "r", encoding="utf-8") as fh:
            js_src = fh.read()
        self.assertNotIn("AIza", js_src)

    def test_02_validate_nano_uses_backend_paise_math(self):
        prods = {p["name"]: p["selling_price"] for p in self.client.get("/api/products").json()["products"]}
        tea_price = next(v for k, v in prods.items() if "tea" in k.lower())
        parle_price = next(v for k, v in prods.items() if "parle" in k.lower())
        expected_total = round(tea_price * 1 + parle_price * 2, 2)

        res = self.client.post("/api/ai/validate_nano", json={
            "nano_json": {
                "intent": "sale",
                "customer": "Ravi",
                "items": [
                    {"product": "Tea", "quantity": 1, "total_price": 9999},
                    {"product": "Parle-G", "quantity": 2, "total_price": 9999},
                ],
                "mode": "udhaar",
            },
            "original_text": "Ravi took 1 tea and 2 Parle-G on udhaar",
            "lang": "ta-IN",
            "provider": "gemini_nano_android_aicore",
        })
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "confirm")
        self.assertEqual(data["ai_provider"], "gemini_nano_android_aicore")
        self.assertEqual(data["language"], "ta-IN")
        self.assertEqual(data["bill"]["grand_total"], expected_total)
        self.assertNotEqual(data["bill"]["grand_total"], 9999 * 2)
        self.assertTrue(data["requires_confirmation"])

    def test_03_validate_nano_fallback_needed_on_unknown(self):
        res = self.client.post("/api/ai/validate_nano", json={
            "nano_json": {"intent": "UNKNOWN_COMMAND"},
            "original_text": "random unrecognized input",
            "lang": "hi-IN",
            "provider": "gemini_nano_android_aicore",
        })
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "fallback_needed")

    def test_04_registry_tracks_all_six_capabilities_for_22_languages(self):
        res = self.client.get("/api/languages/capabilities")
        self.assertEqual(res.status_code, 200)
        langs = res.json()["languages"]
        self.assertEqual(len(langs), 22)
        required_keys = {
            "speech_recognition_available",
            "ai_understanding_available",
            "translation_available",
            "text_to_speech_available",
            "tested_language_and_voice",
            "provider_used",
        }
        by_code = {item["code"]: item for item in langs}
        for item in langs:
            self.assertTrue(required_keys.issubset(item.keys()), f"Missing registry keys in {item['code']}")
        self.assertTrue(by_code["ur-IN"]["rtl"])
        self.assertFalse(by_code["sat-IN"]["speech_recognition_available"])
        self.assertTrue(by_code["hi-IN"]["speech_recognition_available"])

    def test_05_execute_preserves_tx_id_and_cross_language_replay(self):
        exec_res = self.client.post("/api/ai/execute", json={
            "confirmed": True,
            "client_tx_id": "tx-hybrid-replay-1",
            "lang": "hi-IN",
            "structured_json": {
                "intent": "sale",
                "customer": "Ravi",
                "item": "Tea Packets",
                "qty": 2,
                "unit": "packet",
                "amount": 20,
                "mode": "cash",
            },
        })
        self.assertEqual(exec_res.status_code, 200)
        ex = exec_res.json()
        self.assertIsNotNone(ex["replay_meta"]["vars"].get("tx_id"))
        self.assertTrue(ex["replay_meta"]["vars"].get("date"))

        tr = self.client.post("/api/ai/translate_replay", json={
            "text": ex["speech_text"],
            "source_lang": "hi-IN",
            "target_lang": "bn-IN",
            "replay_meta": ex["replay_meta"],
        })
        self.assertEqual(tr.status_code, 200)
        tr_data = tr.json()
        self.assertEqual(tr_data["target_lang"], "bn-IN")
        self.assertIn("20", tr_data["translated_text"])
        self.assertEqual(tr_data["preserved_tx_id"], ex["replay_meta"]["vars"]["tx_id"])

    def test_06_android_aicore_wrapper_files_present(self):
        root = os.path.dirname(os.path.dirname(__file__))
        gradle = os.path.join(root, "android", "app", "build.gradle.kts")
        manifest = os.path.join(root, "android", "app", "src", "main", "AndroidManifest.xml")
        bridge = os.path.join(root, "android", "app", "src", "main", "java", "com", "dukaandost", "app", "GeminiNanoBridge.kt")
        activity = os.path.join(root, "android", "app", "src", "main", "java", "com", "dukaandost", "app", "MainActivity.kt")
        for p in (gradle, manifest, bridge, activity):
            self.assertTrue(os.path.exists(p), f"Missing Android wrapper file: {p}")

        with open(gradle, "r", encoding="utf-8") as fh:
            self.assertIn("com.google.mlkit:genai-prompt", fh.read())
        with open(manifest, "r", encoding="utf-8") as fh:
            self.assertIn("com.google.android.aicore", fh.read())
        with open(bridge, "r", encoding="utf-8") as fh:
            bsrc = fh.read()
            self.assertIn("checkAvailability", bsrc)
            self.assertIn("downloadModel", bsrc)
            self.assertIn("interpretOnDevice", bsrc)
            self.assertNotIn("AIza", bsrc)


if __name__ == "__main__":
    unittest.main()
