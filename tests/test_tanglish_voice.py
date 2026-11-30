import os
import subprocess
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db
from backend.i18n import detect_tanglish
from backend.main import app


class TanglishVoiceAndNluTests(unittest.TestCase):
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

    def test_01_tanglish_detection_and_kirana_queries(self):
        # Pure Tanglish, Chennai colloquial, mixed Tamil-English
        self.assertTrue(detect_tanglish("Inniki evlo sale aachu machan?"))
        self.assertTrue(detect_tanglish("Parle-G rate enna?"))
        self.assertTrue(detect_tanglish("Stock kammi ethana irukku?"))
        self.assertFalse(detect_tanglish("How many products are in my shop?"))

        queries = [
            ("Inniki evlo sale aachu?", "DAILY_SUMMARY"),
            ("Naethu evlo sale aachu?", "YESTERDAY_SALES"),
            ("Parle-G rate enna?", "PRODUCT_PRICE"),
            ("Ethana product shop-la irukku?", "PRODUCT_COUNT"),
            ("Stock kammi ethana irukku?", "CHECK_STOCK"),
            ("Kadan list kaattu machan", "CHECK_CUSTOMER_BALANCE"),
            ("Inniki selavu evlo?", "EXPENSES_SUMMARY"),
        ]
        for q, expected_intent in queries:
            res = self.client.post("/api/ai/interpret", json={
                "text": q,
                "lang": "en-IN",
                "selected_language": "en-IN",
                "conversation_id": "conv-tanglish-qa",
            })
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertEqual(body["language"], "tanglish", f"Failed detecting tanglish on: {q}")
            self.assertEqual(body["response_language"], "tanglish")
            self.assertEqual(body["intent"], expected_intent, f"Wrong intent on: {q} -> {body}")
            self.assertGreater(len(body["speech_text"]), 5)

    def test_02_tanglish_colloquial_sale_and_tts_wav(self):
        res = self.client.post("/api/ai/interpret", json={
            "text": "Ravi 2 tea packet 40 rooba kadan eduthan",
            "selected_language": "en-IN",
            "conversation_id": "conv-tanglish-sale",
        })
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["language"], "tanglish")
        self.assertEqual(body["intent"], "RECORD_SALE")
        self.assertEqual(body["status"], "confirm")
        self.assertEqual(body["customer"], "Ravi")
        self.assertEqual(body["total_price"], 40.0)
        self.assertIn("Ravi", body["speech_text"])
        self.assertIn("40", body["speech_text"])

        # Follow-up in ambiguous wording stays Tanglish on same conversation_id
        followup = self.client.post("/api/ai/interpret", json={
            "text": "What about yesterday?",
            "selected_language": "tanglish",
            "conversation_id": "conv-tanglish-sale",
        })
        self.assertEqual(followup.status_code, 200)
        self.assertEqual(followup.json()["language"], "tanglish")

        # Synthesize WAV voice for Tanglish response cleanly
        tts = self.client.post("/api/voice/tts", json={
            "text": body["speech_text"],
            "lang_code": "tanglish",
            "selected_language": "tanglish",
            "response_language": "tanglish",
            "tts_language": "tanglish",
        })
        self.assertEqual(tts.status_code, 200)
        self.assertEqual(tts.content[:4], b"RIFF")

    def test_03_frontend_stt_inspect_transcript_in_jsc(self):
        # Simulate SpeechRecognition raw transcript results passing through DukaanVoice.inspectTranscript
        jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
        js_harness = """
        const window = globalThis;
        globalThis.navigator = { onLine: true };
        """
        for path in ("js/languages.js", "js/voice_session.js", "js/voice.js"):
            with open(path, encoding="utf-8") as fh:
                js_harness += "\n" + fh.read()
        js_harness += """
        const good = window.DukaanVoice.inspectTranscript('Inniki evlo sale aachu', ['iniki evlo sale achu'], 0.91, 'en-IN');
        if (!good.valid || good.detectedStyle !== 'tanglish' || good.originalTranscript !== 'Inniki evlo sale aachu') {
          throw new Error('Failed valid Tanglish STT inspection: ' + JSON.stringify(good));
        }
        const lowConf = window.DukaanVoice.inspectTranscript('iniki', [], 0.30, 'en-IN');
        if (lowConf.valid || lowConf.issues.indexOf('low_confidence_stt') === -1) {
          throw new Error('Failed low confidence rejection: ' + JSON.stringify(lowConf));
        }
        const noiseOnly = window.DukaanVoice.inspectTranscript('uh hmm...', [], 0.85, 'en-IN');
        if (noiseOnly.valid || noiseOnly.issues.indexOf('noise_only_transcript') === -1) {
          throw new Error('Failed noise-only rejection: ' + JSON.stringify(noiseOnly));
        }
        """
        proc = subprocess.run([jsc, "-e", js_harness], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_04_frontend_voice_output_prefers_server_tts_and_falls_back(self):
        # Verify speakResponse calls /api/voice/tts when online and plays audio cleanly without hanging
        jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
        js_harness = """
        const window = globalThis;
        let fetchedTts = false;
        let playedAudio = false;
        globalThis.navigator = { onLine: true };
        globalThis.URL = { createObjectURL: () => 'blob:mock-wav', revokeObjectURL: () => {} };
        globalThis.fetch = async (url) => {
          if (url === '/api/voice/tts') {
            fetchedTts = true;
            return {
              ok: true,
              status: 200,
              headers: { get: () => 'macos-native-voice:Rishi' },
              blob: async () => new Uint8Array([82, 73, 70, 70])
            };
          }
          throw new Error('Unexpected fetch: ' + url);
        };
        globalThis.Audio = function () {
          return {
            play: async () => { playedAudio = true; },
            pause: () => {},
            currentTime: 0
          };
        };
        """
        for path in ("js/languages.js", "js/voice_session.js", "js/voice.js"):
            with open(path, encoding="utf-8") as fh:
                js_harness += "\n" + fh.read()
        js_harness += """
        (async () => {
          window.DukaanVoiceSession.setSelectedLanguage('tanglish');
          const res = await window.DukaanVoice.speakResponse({
            text: 'Inniki total 100 rooba sale aachu.',
            langCode: 'tanglish',
            force: true
          });
          if (!res.spoken || !fetchedTts || !playedAudio) {
            throw new Error('Voice output failed: ' + JSON.stringify({ res, fetchedTts, playedAudio }));
          }
          print('VOICE_OUTPUT_JSC_OK');
        })().catch((e) => { print('ERR:' + e.message); throw e; });
        """
        proc = subprocess.run([jsc, "-e", js_harness], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        self.assertIn("VOICE_OUTPUT_JSC_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
