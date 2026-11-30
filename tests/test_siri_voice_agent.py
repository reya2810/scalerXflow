import json
import os
import subprocess
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.db import init_db
from backend.main import app


def parse_sse(raw_text: str):
    events = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        ev_name = "message"
        data_lines = []
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append({"event": ev_name, "data": json.loads("\n".join(data_lines))})
    return events


class SiriVoiceAgentIntegrationTest(unittest.TestCase):
    def setUp(self):
        self.prev_db_path = os.environ.get("DUKAAN_DB_PATH")
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        os.environ["DUKAAN_DB_PATH"] = self.tmp.name
        init_db(self.tmp.name)
        self.client = TestClient(app)

    def tearDown(self):
        if self.prev_db_path is None:
            os.environ.pop("DUKAAN_DB_PATH", None)
        else:
            os.environ["DUKAAN_DB_PATH"] = self.prev_db_path
        if os.path.exists(self.tmp.name):
            os.unlink(self.tmp.name)

    def test_all_required_business_agent_queries_and_confirmation_flow(self):
        # 1. What are today's sales?
        r1 = self.client.post("/api/ai/interpret", json={"text": "What are today's sales?", "selected_language": "en-IN"})
        self.assertEqual(r1.status_code, 200)
        d1 = r1.json()
        self.assertEqual(d1["intent"], "DAILY_SUMMARY")
        self.assertTrue(d1["verified"])
        self.assertTrue(len(d1.get("plan_steps", [])) >= 2)

        # 2. Compare today's sales with yesterday's.
        r2 = self.client.post("/api/ai/interpret", json={"text": "Compare today's sales with yesterday's.", "selected_language": "en-IN"})
        self.assertEqual(r2.status_code, 200)
        d2 = r2.json()
        self.assertEqual(d2["intent"], "SALES_COMPARISON")
        self.assertEqual(d2["tool_used"], "compare_sales_tool")
        self.assertIn("yesterday", d2["speech_text"].lower())

        # 3. Which products are running low?
        r3 = self.client.post("/api/ai/interpret", json={"text": "Which products are running low?", "selected_language": "en-IN"})
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["intent"], "CHECK_STOCK")

        # 4. Show my best-selling products.
        r4 = self.client.post("/api/ai/interpret", json={"text": "Show my best-selling products.", "selected_language": "en-IN"})
        self.assertEqual(r4.status_code, 200)
        self.assertEqual(r4.json()["intent"], "BUSINESS_ANALYSIS")

        # 5. Add a new product (requires confirmation before saving, then verified)
        r5 = self.client.post("/api/ai/interpret", json={"text": "Add Britannia Marie Gold, selling price 20 rupees, stock 25 packets.", "selected_language": "en-IN"})
        self.assertEqual(r5.status_code, 200)
        d5 = r5.json()
        self.assertTrue(d5["requires_confirmation"])
        self.assertIn("structured_json", d5)

        ex5 = self.client.post(
            "/api/ai/execute",
            json={"structured_json": d5["structured_json"], "confirmed": True, "lang": "en-IN"},
        )
        self.assertEqual(ex5.status_code, 200)
        self.assertTrue(ex5.json()["ok"])

        # 6. Record a sale for Ravi and find customer purchase history
        sale = self.client.post("/api/ai/interpret", json={"text": "Ravi took 2 Britannia Marie Gold cash", "selected_language": "en-IN"}).json()
        if sale.get("requires_confirmation"):
            self.client.post("/api/ai/execute", json={"structured_json": sale["structured_json"], "confirmed": True, "lang": "en-IN"})
        r6 = self.client.post("/api/ai/interpret", json={"text": "Find Ravi's purchase history.", "selected_language": "en-IN"})
        self.assertEqual(r6.status_code, 200)
        d6 = r6.json()
        self.assertEqual(d6["intent"], "CUSTOMER_HISTORY")
        self.assertEqual(d6["tool_used"], "fetch_customer_history")
        self.assertIn("Ravi", d6["speech_text"])

        # 7. Create a sales report
        r7 = self.client.post("/api/ai/interpret", json={"text": "Create a sales report.", "selected_language": "en-IN"})
        self.assertEqual(r7.status_code, 200)
        d7 = r7.json()
        self.assertEqual(d7["intent"], "SALES_REPORT")
        self.assertEqual(d7["tool_used"], "generate_sales_report")
        self.assertIn("Sales Report", d7["speech_text"])

        # 8. Explain my business performance
        r8 = self.client.post("/api/ai/interpret", json={"text": "Explain my business performance.", "selected_language": "en-IN"})
        self.assertEqual(r8.status_code, 200)
        self.assertEqual(r8.json()["intent"], "BUSINESS_ANALYSIS")

    def test_sse_voice_stream_and_language_lock(self):
        res = self.client.post(
            "/api/voice/stream",
            json={
                "text": "Create a sales report.",
                "selected_language": "en-IN",
                "response_language": "en-IN",
                "conversation_id": "sse-test-1",
                "request_id": "req-sse-1",
            },
        )
        self.assertEqual(res.status_code, 200)
        events = parse_sse(res.text)
        ev_names = [e["event"] for e in events]
        self.assertIn("status", ev_names)
        self.assertIn("plan", ev_names)
        self.assertIn("sentence", ev_names)
        self.assertEqual(ev_names[-1], "final")
        final_data = events[-1]["data"]
        self.assertEqual(final_data["intent"], "SALES_REPORT")
        self.assertEqual(final_data["selected_language"], "en-IN")

        # Mismatched language blocked cleanly
        bad = self.client.post(
            "/api/voice/stream",
            json={"text": "What are today's sales?", "selected_language": "ta-IN", "response_language": "en-IN"},
        )
        self.assertEqual(bad.status_code, 400)

    def test_tamil_tanglish_mixed_conversation_context(self):
        conv_id = "ctx-tanglish-42"
        r1 = self.client.post(
            "/api/ai/interpret",
            json={"text": "Inniki evlo sale aachu?", "selected_language": "en-IN", "conversation_id": conv_id},
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json()["language"], "tanglish")

        r2 = self.client.post(
            "/api/ai/interpret",
            json={"text": "Compare with yesterday", "selected_language": "en-IN", "conversation_id": conv_id},
        )
        self.assertEqual(r2.status_code, 200)
        # Remembers Tanglish session preference on follow-up
        self.assertEqual(r2.json()["language"], "tanglish")

    def test_phase5_tanglish_conversation_pronouns_and_verified_stock_update(self):
        conv_id = "phase5-e2e-tanglish"
        # 1. Today sales
        t1 = self.client.post("/api/ai/interpret", json={"text": "Inniki sales evlo?", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t1["intent"], "DAILY_SUMMARY")
        self.assertEqual(t1["language"], "tanglish")

        # 2. Yesterday sales
        t2 = self.client.post("/api/ai/interpret", json={"text": "Nethu sales evlo?", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t2["intent"], "YESTERDAY_SALES")

        # 3. Comparison in natural Tanglish ("Inniki sales nethu vida adhigama?")
        t3 = self.client.post("/api/ai/interpret", json={"text": "Inniki sales nethu vida adhigama?", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t3["intent"], "SALES_COMPARISON")
        self.assertEqual(t3["tool_used"], "compare_sales_tool")

        # 4. Low stock products
        t4 = self.client.post("/api/ai/interpret", json={"text": "Low stock products sollu.", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t4["intent"], "CHECK_STOCK")

        # 5. Best selling product -> sets active conversation product context
        t5 = self.client.post("/api/ai/interpret", json={"text": "Best selling product edhu?", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t5["intent"], "BUSINESS_ANALYSIS")

        # 6. Follow-up pronoun "Indha product details sollu."
        t6 = self.client.post("/api/ai/interpret", json={"text": "Indha product details sollu.", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t6["intent"], "PRODUCT_DETAILS")
        self.assertEqual(t6["tool_used"], "get_product_details")
        self.assertNotIn("Pannu", t6["speech_text"])

        # 7. Follow-up pronoun "Indha product stock 20 add pannu." -> confirm -> verified DB write
        t7 = self.client.post("/api/ai/interpret", json={"text": "Indha product stock 20 add pannu.", "selected_language": "en-IN", "conversation_id": conv_id}).json()
        self.assertEqual(t7["intent"], "UPDATE_STOCK")
        self.assertTrue(t7["requires_confirmation"])
        self.assertEqual(t7["structured_json"]["qty"], 20)

        ex = self.client.post("/api/ai/execute", json={"structured_json": t7["structured_json"], "confirmed": True, "lang": "tanglish"}).json()
        self.assertTrue(ex["ok"])
        self.assertEqual(ex["intent"], "stock_delivery")
        self.assertEqual(ex["result"]["added_qty"], 20.0)

    def test_dukaan_dost_voice_agent_fsm_and_barge_in_via_jsc(self):
        jsc_path = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
        if not os.path.exists(jsc_path):
            self.skipTest("JavaScriptCore CLI not available")

        script = """
        var window = globalThis;
        var parsed = DukaanVoiceAgent.parseSseChunk('', 'event: status\\ndata: {"stage":"THINKING"}\\n\\nevent: sentence\\ndata: {"sentence":"One.","language":"en-IN"}\\n\\n');
        if (parsed.events.length !== 2) throw new Error('Expected 2 SSE events');

        var states = [];
        var canceledCount = 0;
        var q = new DukaanVoiceAgent.SentenceTtsQueue({
          fetchFn: function() { return new Promise(function(){}); },
          createAudioFn: function() { return { play: function(){ return Promise.resolve(); }, pause: function(){ canceledCount++; } }; },
          createObjectUrlFn: function() { return 'blob:test'; },
          revokeObjectUrlFn: function() {}
        });
        var ctrl = new DukaanVoiceAgent.VoiceAgentController({
          ttsQueue: q,
          onStateChange: function(info) { states.push(info.state); },
          onResumeListening: function() { states.push('RESUMED_MIC'); },
          onStopListening: function() { states.push('STOPPED_MIC'); }
        });
        ctrl.startHandsFree();
        ctrl.transition('SPEAKING');
        q.queue.push({ sentence: 'Chunk A', epoch: q.epoch });
        q.currentAudio = { pause: function(){ canceledCount++; }, src: 'x' };
        var ok = ctrl.handleBargeIn();
        if (!ok) throw new Error('Barge-in should succeed during SPEAKING');
        if (canceledCount < 1) throw new Error('Audio should pause on barge-in');
        if (q.queue.length !== 0) throw new Error('Queue must clear on barge-in');
        ctrl.setMuted(true);
        if (!ctrl.muted) throw new Error('Mute failed');
        ctrl.stopHandsFree();
        if (ctrl.state !== 'IDLE' || ctrl.continuousMode !== false) throw new Error('stopHandsFree failed');
        print('DUKAAN_FSM_OK:' + states.join(','));
        """
        proc = subprocess.run(
            [jsc_path, "js/voice_agent.js", "-e", script],
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("DUKAAN_FSM_OK:", proc.stdout)
        self.assertIn("INTERRUPTED", proc.stdout)
        self.assertIn("RESUMED_MIC", proc.stdout)
        self.assertIn("STOPPED_MIC", proc.stdout)

    def test_speech_recognition_transient_abort_retries_without_error_banner(self):
        jsc_path = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
        if not os.path.exists(jsc_path):
            self.skipTest("JavaScriptCore CLI not available")

        script = """
        var window = globalThis;
        var timers = [];
        var attempts = 0;
        var errorCalls = 0;
        var resultCalls = 0;
        function setTimeout(fn) { timers.push(fn); return timers.length; }
        function clearTimeout() {}
        function FakeSpeechRec() {
          attempts++;
          this.attemptId = attempts;
        }
        FakeSpeechRec.prototype.start = function() {
          var self = this;
          if (self.attemptId === 1) {
            if (self.onerror) self.onerror({ error: 'aborted' });
            if (self.onend) self.onend();
          } else {
            if (self.onstart) self.onstart();
            if (self.onresult) {
              var ev = {
                resultIndex: 0,
                results: [{
                  isFinal: true,
                  length: 1,
                  0: { transcript: 'வணக்கம்', confidence: 0.95 }
                }]
              };
              self.onresult(ev);
            }
            if (self.onend) self.onend();
          }
        };
        FakeSpeechRec.prototype.stop = function() { if (this.onend) this.onend(); };
        FakeSpeechRec.prototype.abort = function() { if (this.onerror) this.onerror({ error: 'aborted' }); };
        window.SpeechRecognition = FakeSpeechRec;
        window.navigator = {};
        """
        with open("js/languages.js", "r", encoding="utf-8") as f:
            langs_src = f.read()
        with open("js/voice_session.js", "r", encoding="utf-8") as f:
            sess_src = f.read()
        with open("js/voice.js", "r", encoding="utf-8") as f:
            voice_src = f.read()

        full_js = (
            script
            + "\n"
            + langs_src
            + "\n"
            + sess_src
            + "\n"
            + voice_src
            + """
            DukaanVoice.startListening('ta-IN', {
              onError: function() { errorCalls++; },
              onResult: function(t) { if (t === 'வணக்கம்') resultCalls++; }
            });
            while (timers.length) {
              var fn = timers.shift();
              fn();
            }
            if (attempts !== 2) throw new Error('Expected 2 attempts, got ' + attempts);
            if (errorCalls !== 0) throw new Error('Expected 0 errors after retry recovery, got ' + errorCalls);
            if (resultCalls !== 1) throw new Error('Expected transcript recovered on retry');
            print('ABORT_RETRY_OK');
            """
        )
        proc = subprocess.run([jsc_path, "-e", full_js], capture_output=True, text=True, check=True)
        self.assertIn("ABORT_RETRY_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
