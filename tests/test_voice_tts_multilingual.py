import os
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend import db
from backend.i18n import LANGUAGE_PACKS
from backend.main import app


SAMPLE_PHRASES_10 = [
    ("hi-IN", "रवि ने 40 रुपये के दो चाय पैकेट उधार लिए।", "रुपये"),
    ("brx-IN", "रबिया 40 रांनि नै पेकेट साहा बाकियाव लादों।", "रां"),
    ("doi-IN", "रवि ने 40 रुपए दी दो चाय पत्ती उधार लैती।", "रुपए"),
    ("mai-IN", "रवि 40 रुपैया के दू पैकेट चाय उधार लेलनि।", "रुपैया"),
    ("or-IN", "ରବି 40 ଟଙ୍କାର ଦୁଇ ପ୍ୟାକେଟ୍ ଚାହା ବାକିରେ ନେଇଛି।", "ଟଙ୍କା"),
    ("pa-IN", "ਰਵੀ ਨੇ 40 ਰੁਪਏ ਦੇ ਦੋ ਚਾਹ ਦੇ ਪੈਕੇਟ ਉਧਾਰ ਲਏ।", "ਰੁਪਏ"),
    ("sa-IN", "रविः 40 रूप्यकाणां द्वे चायपुटिके ऋणतः गृहीतवान्।", "रूप्यक"),
    ("sat-IN", "ᱨᱟᱹᱵᱤ 40 ᱴᱟᱠᱟ ᱨᱮᱱᱟᱜ ᱵᱟᱨᱭᱟ ᱪᱟ ᱯᱮᱠᱮᱴ ᱩᱫᱷᱟᱹᱨ ᱛᱮ ᱤᱫᱤ ᱠᱮᱫᱟ।", "ᱴᱟᱠᱟ"),
    ("sd-IN", "روي چاليهن رپين جا ٻه چانهه جا پيڪيٽ اوڌر تي ورتا.", "رپي"),
    ("ta-IN", "ரவி 40 ரூபாய்க்கு இரண்டு டீ பாக்கெட் கடனில் வாங்கினார்.", "ரூபாய்"),
]


class VoiceAndTenLanguagesTests(unittest.TestCase):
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

    def test_01_ten_languages_native_sales_and_tts_wav_generation(self):
        for lang, sample_text, expected_curr_root in SAMPLE_PHRASES_10:
            res = self.client.post("/api/ai/interpret", json={
                "text": sample_text,
                "lang": lang,
            })
            self.assertEqual(res.status_code, 200, f"{lang} HTTP fail")
            data = res.json()
            self.assertEqual(data["status"], "confirm", f"{lang} failed to understand `{sample_text}`: {data}")
            self.assertEqual(data["language"], lang)
            self.assertEqual(data["customer"], "Ravi")
            self.assertEqual(data["quantity"], 2.0)
            self.assertEqual(data["payment_type"], "credit")
            self.assertIn(expected_curr_root, data["speech_text"])

            tts_res = self.client.post("/api/voice/tts", json={
                "text": data["speech_text"],
                "lang_code": lang,
                "speed": 0.92,
            })
            self.assertEqual(tts_res.status_code, 200, f"TTS failed for {lang}: {tts_res.text}")
            self.assertEqual(tts_res.headers.get("content-type"), "audio/wav")
            self.assertGreater(len(tts_res.content), 1000)
            self.assertEqual(tts_res.content[:4], b"RIFF")

    def test_02_native_sales_queries_and_switch_across_reported_languages(self):
        native_queries = [
            ("hi-IN", "आज की बिक्री बताओ"),
            ("ta-IN", "இன்றைய விற்பனை எவ்வளவு"),
            ("pa-IN", "ਅੱਜ ਦੀ ਵਿਕਰੀ"),
            ("or-IN", "ଆଜିର ବିକ୍ରି"),
            ("brx-IN", "दिनैनि फाननाय"),
            ("doi-IN", "अज्ज दी बिक्री"),
            ("mai-IN", "आजुक बिक्री"),
            ("sa-IN", "अद्यतन विक्रयः"),
            ("sat-IN", "ᱛᱮᱦᱮᱧᱟᱜ ᱟᱹᱠᱷᱨᱤᱧ"),
            ("sd-IN", "اڄ جو وڪرو"),
        ]
        for lang, q in native_queries:
            res = self.client.post("/api/ai/interpret", json={"text": q, "lang": lang}).json()
            self.assertEqual(res["status"], "answer", f"Daily sales query failed in {lang}: {res}")
            self.assertEqual(res["language"], lang)
            self.assertIn(LANGUAGE_PACKS[lang]["currency"][:2], res["speech_text"])

        sw = self.client.post("/api/ai/interpret", json={"text": "தமிழ் மொழியில் பேசு", "lang": "hi-IN"}).json()
        self.assertEqual(sw["intent"], "CHANGE_LANGUAGE")
        self.assertEqual(sw["target_language"], "ta-IN")


if __name__ == "__main__":
    unittest.main()
