"""
ML DUMAN (SMOKE) TESTI (asama 6): train.py sahte CSV'lerle cokmeden model_phone.pkl uretiyor mu?

- Her test GECICI bir klasorde calisir: --data, --out ve --plot ciktisi (rssi_by_location.png) oraya yazilir.
- Gercek ml/ml_pipeline/ml_pipeline/model.pkl ve model_phone.pkl'a DOKUNULMAZ; test sonunda
  ozetleri (SHA-256) degismedi mi diye kontrol edilir.
- Sahte CSV'ler RssiLogger.kt'nin yazdigi bicimde: time,platform,phone_model,room,rssi,label,location,carry

Calistirma (proje kokunde):  python tests/ml/test_train_smoke.py
(python -m unittest kullanma: kurulu "ultralytics" paketinin "tests" modulu ad cakismasi yapiyor)
"""

import hashlib
import os
import pickle
import random
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ML_DIR = os.path.join(ROOT, "ml", "ml_pipeline", "ml_pipeline")
TRAIN = os.path.join(ML_DIR, "train.py")
REAL_MODELS = [os.path.join(ML_DIR, n) for n in ("model.pkl", "model_phone.pkl")]
HEADER = "time,platform,phone_model,room,rssi,label,location,carry"

INSIDE = {"front_row": -55, "back_row": -68, "door_inside_closed": -72}
OUTSIDE = {"door_outside_closed": -80, "corridor_10m": -88}


def digest(path):
    if not os.path.exists(path):
        return None
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def write_csv(folder, day, phone, platform="android", seconds=200, seed=0, zero_rows=False):
    """Bir gun + bir telefon icin her konumda ~1 sn aralikli olcumler (bir dosya)."""
    rnd = random.Random(seed)
    lines = [HEADER]
    t = datetime(2026, 12, day, 9, 0, tzinfo=timezone.utc)
    for location, base in {**INSIDE, **OUTSIDE}.items():
        label = 1 if location in INSIDE else 0
        for carry in ("hand", "pocket"):
            for _ in range(seconds // 4):
                rssi = base + rnd.randint(-6, 6) + (-5 if carry == "pocket" else 0)
                if zero_rows and rnd.random() < 0.05:
                    rssi = 0          # iPhone duyamadiginda 0 yazar: train.py atmali
                lines.append(f"{t.strftime('%Y-%m-%dT%H:%M:%S.')}{t.microsecond // 1000:03d}Z,{platform},{phone},203,{rssi},{label},{location},{carry}")
                t += timedelta(milliseconds=1100)
            t += timedelta(seconds=30)    # konum degisirken kayit durur: yeni olcum parcasi
    name = f"202612{day:02d}_090000_{phone}_mixed.csv"
    with open(os.path.join(folder, name), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    return name


def run_train(workdir, *args):
    env = dict(os.environ, PYTHONIOENCODING="utf-8", MPLBACKEND="Agg")
    return subprocess.run([sys.executable, TRAIN, *args], cwd=workdir, capture_output=True,
                          text=True, encoding="utf-8", errors="replace", env=env, timeout=300)


class TrainSmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = {p: digest(p) for p in REAL_MODELS}

    @classmethod
    def tearDownClass(cls):
        after = {p: digest(p) for p in REAL_MODELS}
        assert after == cls.before, f"GERCEK MODEL DOSYASI DEGISTI: {cls.before} -> {after}"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="train_smoke_")
        self.dir = self.tmp.name
        self.data = os.path.join(self.dir, "data")
        os.makedirs(self.data)

    def tearDown(self):
        self.tmp.cleanup()

    def load_model(self, path):
        with open(path, "rb") as f:
            return pickle.load(f)

    def test_two_days_two_phones_split_day_with_plot(self):
        write_csv(self.data, 1, "SM-S928B", seed=1)
        write_csv(self.data, 1, "Pixel_7", seed=2)
        write_csv(self.data, 2, "SM-S928B", seed=3)
        write_csv(self.data, 2, "Pixel_7", seed=4, zero_rows=True)
        out = os.path.join(self.dir, "model_phone.pkl")
        r = run_train(self.dir, "--data", self.data, "--out", out, "--split", "day", "--plot")
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        self.assertIn("Egitim tamamlandi", r.stdout)
        self.assertTrue(os.path.exists(out))
        self.assertTrue(os.path.exists(os.path.join(self.dir, "rssi_by_location.png")), "--plot grafigi gecici klasore yazilmali")
        m = self.load_model(out)
        for key in ("model", "features", "window_s", "kalman_q", "kalman_r", "test_split", "test_accuracy", "rows", "trained_at"):
            self.assertIn(key, m)
        self.assertEqual(m["test_split"], "day")
        self.assertIn(m["window_s"], (0, 10, 20))
        self.assertGreater(m["test_accuracy"], 0.8, "ic/dis 15+ dB ayrik sahte veride model ogrenebilmeli")
        # Model yeni ornek icin tahmin uretiyor (ozellik sayisi kayitla ayni)
        pred = m["model"].predict([[-55] * len(m["features"]), [-90] * len(m["features"])])
        self.assertEqual(list(pred), [1, 0])

    def test_split_phone(self):
        write_csv(self.data, 1, "SM-S928B", seed=5)
        write_csv(self.data, 1, "Pixel_7", seed=6)
        out = os.path.join(self.dir, "m.pkl")
        r = run_train(self.dir, "--data", self.data, "--out", out, "--split", "phone")
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        self.assertEqual(self.load_model(out)["test_split"], "phone_model")

    def test_single_day_single_phone_warns_but_trains(self):
        write_csv(self.data, 1, "SM-S928B", seed=7)
        out = os.path.join(self.dir, "m.pkl")
        r = run_train(self.dir, "--data", self.data, "--out", out)
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        self.assertIn("UYARI: Tek", r.stdout)
        self.assertTrue(os.path.exists(out))

    def test_ios_zero_rows_are_dropped(self):
        write_csv(self.data, 1, "iPhone_13", platform="ios", seed=8, zero_rows=True)
        write_csv(self.data, 2, "iPhone_13", platform="ios", seed=9, zero_rows=True)
        out = os.path.join(self.dir, "m.pkl")
        r = run_train(self.dir, "--data", self.data, "--out", out)
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        self.assertRegex(r.stdout, r"gecersiz [1-9]\d* satir atildi")

    def test_empty_folder_fails_cleanly(self):
        r = run_train(self.dir, "--data", self.data, "--out", os.path.join(self.dir, "m.pkl"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("CSV dosyasi yok", r.stdout + r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_missing_column_fails_cleanly(self):
        with open(os.path.join(self.data, "bad.csv"), "w", encoding="utf-8") as f:
            f.write("time,platform,rssi,label\n2026-12-01T09:00:00.000Z,android,-60,1\n")
        r = run_train(self.dir, "--data", self.data, "--out", os.path.join(self.dir, "m.pkl"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("eksik sutun", r.stdout + r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_default_out_is_relative_to_cwd_not_ml_folder(self):
        """--out verilmezse model_phone.pkl calisma klasorune yazilir (gercek klasor degismez)."""
        write_csv(self.data, 1, "SM-S928B", seed=10)
        write_csv(self.data, 2, "SM-S928B", seed=11)
        r = run_train(self.dir, "--data", self.data)
        self.assertEqual(r.returncode, 0, r.stdout[-2000:] + r.stderr[-2000:])
        self.assertTrue(os.path.exists(os.path.join(self.dir, "model_phone.pkl")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
