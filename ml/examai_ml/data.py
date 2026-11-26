"""Nạp, chuẩn hoá, lọc cấu trúc và phát hiện trùng cho data/mcq_unified.jsonl.

File gốc chỉ đọc. Mọi đầu ra ghi vào data/derived/.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Iterable

from .schema import has_catch_all, LETTERS
from .text import char_ngrams, comparison_key, jaccard, normalize_text  # noqa: F401 (tái xuất)

UNKNOWN_VALUES = {"", "unknown", "none", "null", "n/a", "na"}
DIFFICULTIES = {"easy", "medium", "hard"}


def clean_label(value: object) -> str | None:
    """Trả về None cho nhãn rỗng/`unknown` để nó bị bỏ khỏi prompt."""
    text = normalize_text(value)
    if text.casefold() in UNKNOWN_VALUES:
        return None
    return text


@dataclass
class Record:
    external_id: str
    source: str
    license: str
    source_type: str
    subject: str | None
    topic: str | None
    difficulty: str | None
    bloom_level: str | None
    question: str
    options: list[str]
    answer: int
    explanation: str | None
    context: str | None
    line_no: int = 0
    # Không bao giờ nâng trạng thái duyệt: dữ liệu nhập luôn coi là chưa duyệt.
    verified: bool = field(default=False)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "Record":
        return Record(**data)


@dataclass
class Rejection:
    line_no: int
    external_id: str | None
    reasons: list[str]


def read_jsonl(path: str | Path) -> tuple[list[tuple[int, dict]], list[Rejection]]:
    rows: list[tuple[int, dict]] = []
    bad: list[Rejection] = []
    with open(path, encoding="utf-8-sig") as fh:
        for line_no, line in enumerate(fh, start=1):
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                bad.append(Rejection(line_no, None, ["invalid_json"]))
                continue
            if not isinstance(obj, dict):
                bad.append(Rejection(line_no, None, ["not_object"]))
                continue
            rows.append((line_no, obj))
    return rows, bad


def normalize_record(raw: dict, line_no: int = 0) -> tuple[Record | None, list[str]]:
    """Chuẩn hoá một bản ghi; trả về (record, lý do loại)."""
    reasons: list[str] = []
    question = normalize_text(raw.get("question"))
    if not question:
        reasons.append("empty_question")

    raw_options = raw.get("options")
    options: list[str] = []
    if not isinstance(raw_options, list) or len(raw_options) != 4:
        reasons.append("options_not_4")
    else:
        options = [normalize_text(o) for o in raw_options]
        if any(not o for o in options):
            reasons.append("empty_option")
        elif len({comparison_key(o) for o in options}) != 4:
            reasons.append("duplicate_options")
        if any(has_catch_all(o) for o in options):
            reasons.append("catch_all_option")

    answer = raw.get("correct_answer")
    if isinstance(answer, bool) or not isinstance(answer, int) or not 0 <= answer <= 3:
        reasons.append("answer_out_of_range")
        answer = -1
    else:
        label = normalize_text(raw.get("correct_answer_label")).upper()
        if label and label != LETTERS[answer]:
            reasons.append("answer_label_mismatch")

    source = normalize_text(raw.get("source"))
    license_ = normalize_text(raw.get("license"))
    if not source:
        reasons.append("missing_source")
    if not license_:
        reasons.append("missing_license")
    external_id = normalize_text(raw.get("external_id") or raw.get("id"))
    if not external_id:
        reasons.append("missing_external_id")

    difficulty = clean_label(raw.get("difficulty"))
    if difficulty is not None:
        difficulty = difficulty.lower()
        if difficulty not in DIFFICULTIES:
            difficulty = None

    if reasons:
        return None, reasons
    return (
        Record(
            external_id=external_id,
            source=source,
            license=license_,
            source_type=normalize_text(raw.get("source_type")),
            subject=clean_label(raw.get("subject")),
            topic=clean_label(raw.get("topic")),
            difficulty=difficulty,
            bloom_level=clean_label(raw.get("bloom_level")),
            question=question,
            options=options,
            answer=answer,
            explanation=clean_label(raw.get("explanation")),
            context=normalize_text(raw.get("context"), keep_newlines=True) or None,
            line_no=line_no,
        ),
        [],
    )


def load_and_filter(path: str | Path) -> tuple[list[Record], list[Rejection]]:
    rows, rejected = read_jsonl(path)
    kept: list[Record] = []
    for line_no, raw in rows:
        rec, reasons = normalize_record(raw, line_no)
        if rec is None:
            rejected.append(Rejection(line_no, normalize_text(raw.get("id")) or None, reasons))
        else:
            kept.append(rec)
    return kept, rejected


def duplicate_key(rec: Record) -> str:
    """Khoá trùng: thân câu + tập options + context, đã chuẩn hoá.

    Options so theo tập (không theo thứ tự) để bắt bản sao bị đảo phương án.
    Hai câu khác options hoặc khác context không bao giờ trùng khoá.
    """
    parts = [
        comparison_key(rec.question),
        "\x1f".join(sorted(comparison_key(o) for o in rec.options)),
        comparison_key(rec.context or ""),
    ]
    return hashlib.sha256("\x1e".join(parts).encode("utf-8")).hexdigest()


def remove_exact_duplicates(records: Iterable[Record]) -> tuple[list[Record], list[Rejection]]:
    seen: dict[str, Record] = {}
    kept: list[Record] = []
    dups: list[Rejection] = []
    for rec in records:
        key = duplicate_key(rec)
        first = seen.get(key)
        if first is not None:
            reason = f"exact_duplicate_of:{first.external_id}"
            if first.options[first.answer] != rec.options[rec.answer] and comparison_key(first.options[first.answer]) != comparison_key(rec.options[rec.answer]):
                reason = f"conflicting_duplicate_of:{first.external_id}"
            dups.append(Rejection(rec.line_no, rec.external_id, [reason]))
            continue
        seen[key] = rec
        kept.append(rec)
    return kept, dups


@dataclass
class NearDuplicate:
    a: str
    b: str
    question_similarity: float
    same_options: bool
    same_context: bool


def find_near_duplicates(records: list[Record], threshold: float = 0.85) -> list[NearDuplicate]:
    """Liệt kê các cặp thân câu gần giống để người xem. KHÔNG xoá gì."""
    grams = [char_ngrams(r.question) for r in records]
    sizes = [len(g) for g in grams]
    pairs: list[NearDuplicate] = []
    for i in range(len(records)):
        for j in range(i + 1, len(records)):
            small, big = sorted((sizes[i], sizes[j]))
            # Cận trên của Jaccard là small/big; bỏ qua sớm.
            if big == 0 or small / big < threshold:
                continue
            sim = jaccard(grams[i], grams[j])
            if sim >= threshold:
                ri, rj = records[i], records[j]
                pairs.append(
                    NearDuplicate(
                        ri.external_id,
                        rj.external_id,
                        round(sim, 4),
                        sorted(map(comparison_key, ri.options)) == sorted(map(comparison_key, rj.options)),
                        comparison_key(ri.context or "") == comparison_key(rj.context or ""),
                    )
                )
    return pairs
