import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from examai_ml.data import Record  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
SOURCE_JSONL = REPO / "data" / "mcq_unified.jsonl"
# Ngân hàng câu hỏi chỉ có ở máy phát triển (D131); bản clone từ GitHub bỏ qua các test cần nó.
requires_bank = pytest.mark.skipif(not SOURCE_JSONL.exists(), reason="thiếu data/mcq_unified.jsonl (chỉ có ở máy)")


def raw(**over):
    base = {
        "id": "x1",
        "subject": "Computer Science",
        "topic": "",
        "question": "Câu hỏi?",
        "options": ["Một", "Hai", "Ba", "Bốn"],
        "correct_answer": 1,
        "correct_answer_label": "B",
        "explanation": "",
        "difficulty": "unknown",
        "bloom_level": "unknown",
        "source": "p-storm/ViCS-MCQ",
        "source_type": "public",
        "license": "CC-BY-4.0",
        "context": "Ngữ cảnh mẫu.",
        "verified": False,
        "review_status": "PENDING",
    }
    base.update(over)
    return base


def rec(i, context="ctx", question=None, source="s", license_="CC-BY-4.0", topic=None, options=None, answer=0):
    return Record(
        external_id=f"r{i}",
        source=source,
        license=license_,
        source_type="public",
        subject="CS",
        topic=topic,
        difficulty=None,
        bloom_level=None,
        question=question or f"Câu hỏi số {i}?",
        options=options or [f"a{i}", f"b{i}", f"c{i}", f"d{i}"],
        answer=answer,
        explanation=None,
        context=context,
        line_no=i,
    )


@pytest.fixture
def write_jsonl(tmp_path):
    def _write(rows, name="in.jsonl"):
        path = tmp_path / name
        with open(path, "w", encoding="utf-8") as fh:
            for r in rows:
                fh.write((r if isinstance(r, str) else json.dumps(r, ensure_ascii=False)) + "\n")
        return path

    return _write
