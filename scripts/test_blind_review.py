import contextlib
import csv
import io
import json
import runpy
import tempfile
import unittest
from pathlib import Path

tool = runpy.run_path(str(Path(__file__).with_name("blind-review.py")))


class BlindReview(unittest.TestCase):
    def test_paired(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            inputs = [root / "arm0.csv", root / "arm1.csv"]
            for path in inputs:
                with path.open("w", encoding="utf8", newline="") as f:
                    writer = csv.writer(f)
                    writer.writerow(["external_id", "question", "context", *"ABCD", "answer_declared", "explanation"])
                    for i in range(2):
                        writer.writerow([str(i), "Câu hỏi?", "</script><img>", *"ABCD", "B", "Lời giải"])
            out = root / "review"
            tool["prepare"](*map(str, inputs), out)
            key = out / "private-key.json"
            data = json.loads(key.read_text())
            self.assertNotIn("arm0.csv", (out / "GV1.html").read_text(encoding="utf8"))
            self.assertNotIn("</script><img>", (out / "GV1.html").read_text(encoding="utf8"))
            forms = [out / "1.json", out / "2.json"]
            for i, form in enumerate(forms):
                grades = {k: dict(answer="B", difficulty="easy", criteria=[True]*6,
                                  decision="use" if v["arm"] else "minor") for k, v in data["key"].items()}
                form.write_text(json.dumps(dict(reviewer="GV"+str(i+1), run=data["run"], grades=grades)))
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                tool["score"](key, *forms)
            report = json.loads(buf.getvalue())
            self.assertEqual(report["kappa"], 1)
            self.assertEqual(report["GV1"]["paired"]["second_only"], 2)
            with self.assertRaises(ValueError):
                tool["score"](key, forms[0], forms[0])
            forms[0].write_text(json.dumps(dict(reviewer="GV1", run=data["run"], grades={})))
            with self.assertRaises(ValueError):
                tool["score"](key, *forms)


if __name__ == "__main__":
    unittest.main()
