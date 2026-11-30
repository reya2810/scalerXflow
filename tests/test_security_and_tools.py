import os
import subprocess
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.auth import create_access_token
from backend.db import get_connection, init_db
from backend.main import app


class SecurityRbacAndToolsTest(unittest.TestCase):
    def setUp(self):
        self.prev_db_path = os.environ.get("DUKAAN_DB_PATH")
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        os.environ["DUKAAN_DB_PATH"] = self.tmp.name
        init_db(self.tmp.name)
        self.client = TestClient(app)

        self.owner_token = create_access_token({
            "id": 1, "username": "owner1", "full_name": "Shop Owner", "shop_name": "Apna Store", "role": "owner"
        })
        self.family_token = create_access_token({
            "id": 2, "username": "staff1", "full_name": "Family Staff", "shop_name": "Apna Store", "role": "family"
        })

    def tearDown(self):
        if self.prev_db_path is None:
            os.environ.pop("DUKAAN_DB_PATH", None)
        else:
            os.environ["DUKAAN_DB_PATH"] = self.prev_db_path
        if os.path.exists(self.tmp.name):
            os.unlink(self.tmp.name)

    def test_agent_tool_authentication_rbac_validation_and_idempotency(self):
        # 1. Unauthenticated access rejected with 401
        r_unauth = self.client.post("/api/agent/tool", json={"tool_name": "get_today_sales", "arguments": {}})
        self.assertEqual(r_unauth.status_code, 401)

        # 2. Family staff can run read-only business tools
        r_read = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.family_token}"},
            json={"tool_name": "get_today_sales", "arguments": {}},
        )
        self.assertEqual(r_read.status_code, 200)
        self.assertTrue(r_read.json()["ok"])
        self.assertTrue(r_read.json()["verified"])

        # 3. Family staff CANNOT delete products or override prices (403 Forbidden)
        r_del_forbid = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.family_token}"},
            json={"tool_name": "delete_product", "arguments": {"product_id": 1}, "confirmed": True},
        )
        self.assertEqual(r_del_forbid.status_code, 403)

        r_price_forbid = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.family_token}"},
            json={"tool_name": "update_product", "arguments": {"product_id": 1, "selling_price": 99}, "confirmed": True},
        )
        self.assertEqual(r_price_forbid.status_code, 403)

        # 4. Invalid tool name & invalid negative stock rejected cleanly (400)
        r_unknown = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.owner_token}"},
            json={"tool_name": "drop_database", "arguments": {}},
        )
        self.assertEqual(r_unknown.status_code, 400)

        r_bad_args = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.owner_token}"},
            json={"tool_name": "update_stock", "arguments": {"product_id": 1, "quantity": -5}, "confirmed": True},
        )
        self.assertEqual(r_bad_args.status_code, 400)

        # 5. Sensitive mutation requires confirmation & prevents duplicate execution via idempotency_key
        conn = get_connection(self.tmp.name)
        initial_stock = float(conn.execute("SELECT current_stock FROM products WHERE id = 1").fetchone()["current_stock"])
        conn.close()

        unconfirmed = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.owner_token}"},
            json={"tool_name": "update_stock", "arguments": {"product_id": 1, "movement_type": "add", "quantity": 20}, "confirmed": False, "idempotency_key": "stk-20"},
        )
        self.assertEqual(unconfirmed.status_code, 200)
        self.assertEqual(unconfirmed.json()["status"], "confirmation_required")

        # Confirm once -> exact +20 change verified post-commit
        confirmed_res = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.owner_token}"},
            json={"tool_name": "update_stock", "arguments": {"product_id": 1, "movement_type": "add", "quantity": 20}, "confirmed": True, "idempotency_key": "stk-20"},
        )
        self.assertEqual(confirmed_res.status_code, 200)
        self.assertTrue(confirmed_res.json()["verified"])
        self.assertEqual(confirmed_res.json()["result"]["verified_stock"], initial_stock + 20)

        # Duplicate replay -> idempotent duplicate prevented (no extra +20!)
        dup_res = self.client.post(
            "/api/agent/tool",
            headers={"Authorization": f"Bearer {self.owner_token}"},
            json={"tool_name": "update_stock", "arguments": {"product_id": 1, "movement_type": "add", "quantity": 20}, "confirmed": True, "idempotency_key": "stk-20"},
        )
        self.assertEqual(dup_res.status_code, 200)
        self.assertTrue(dup_res.json()["duplicate"])

        conn = get_connection(self.tmp.name)
        final_stock = float(conn.execute("SELECT current_stock FROM products WHERE id = 1").fetchone()["current_stock"])
        conn.close()
        self.assertEqual(final_stock, initial_stock + 20)

    def test_shared_voice_engine_served_and_executes_in_jsc(self):
        res = self.client.get("/shared-voice-engine/voice-orchestrator.js")
        self.assertEqual(res.status_code, 200)
        self.assertIn("SiriVoiceOrchestrator", res.text)

        jsc_path = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
        if not os.path.exists(jsc_path):
            self.skipTest("JavaScriptCore CLI not available")

        subprocess.run(
            [
                jsc_path,
                "shared-voice-engine/voice-session-manager.js",
                "shared-voice-engine/microphone-controller.js",
                "shared-voice-engine/audio-playback-manager.js",
                "shared-voice-engine/voice-orchestrator.js",
                "-e",
                "if (!SharedVoiceEngine.SiriVoiceOrchestrator || !SharedVoiceEngine.CentralMicrophoneController) throw new Error('Missing exports'); print('SHARED_ENGINE_JSC_OK');",
            ],
            capture_output=True,
            text=True,
            check=True,
        )


if __name__ == "__main__":
    unittest.main()
