"""Xuất tập huấn luyện dạng `messages` kèm manifest.

- Chỉ câu có context mới vào tập sinh-câu-từ-tài-liệu; câu không có context xuất riêng.
- Dữ liệu gốc không có lời giải. Trường `explanation` của mẫu huấn luyện được lấy
  TRÍCH NGUYÊN VĂN câu trong context khớp nhất với câu hỏi + đáp án đúng, có ghi rõ
  trong manifest; không phải lời giải do người viết hay duyệt.
"""

from __future__ import annotations

import csv
import json
import re
from collections import Counter
from dataclasses import asdict
from datetime import date
from pathlib import Path

from .data import Record, Rejection, find_near_duplicates, load_and_filter, remove_exact_duplicates
from .prompt import assistant_target, build_messages
from .split import SPLITS, leaked_groups, split_records
from .text import comparison_key

NC_MARKERS = ("-NC", "NONCOMMERCIAL", "NON-COMMERCIAL")
_SENT_SPLIT = re.compile(r"(?<=[.!?;:])\s+|\n+")
_WORD = re.compile(r"\w+", re.UNICODE)


def is_noncommercial(license_: str) -> bool:
    up = license_.upper()
    return any(m in up for m in NC_MARKERS)


def evidence_sentence(context: str, question: str, answer_text: str) -> str:
    """Câu trong context có nhiều từ chung nhất với (câu hỏi + đáp án đúng)."""
    target = set(_WORD.findall(comparison_key(question + " " + answer_text)))
    best, best_score = "", -1.0
    for sent in _SENT_SPLIT.split(context):
        sent = sent.strip()
        if not sent:
            continue
        words = set(_WORD.findall(comparison_key(sent)))
        if not words:
            continue
        ans_words = set(_WORD.findall(comparison_key(answer_text)))
        # Ưu tiên từ của đáp án đúng gấp đôi từ của câu hỏi.
        score = len(words & target) + len(words & ans_words)
        if score > best_score:
            best, best_score = sent, score
    return best


def training_example(rec: Record) -> dict:
    if not rec.context:
        raise ValueError("context_required")
    explanation = rec.explanation or ("Căn cứ trong tài liệu: " + evidence_sentence(rec.context, rec.question, rec.options[rec.answer]))
    messages = build_messages(context=rec.context, subject=rec.subject, topic=rec.topic, difficulty=rec.difficulty)
    messages.append({"role": "assistant", "content": assistant_target(rec.question, rec.options, rec.answer, explanation)})
    return {
        "messages": messages,
        "meta": {
            "external_id": rec.external_id,
            "source": rec.source,
            "license": rec.license,
            "explanation_origin": "dataset" if rec.explanation else "extractive_from_context",
        },
    }


def longest_is_correct(rec: Record) -> bool:
    lengths = [len(o) for o in rec.options]
    return lengths[rec.answer] == max(lengths) and lengths.count(max(lengths)) == 1


def _write_jsonl(path: Path, rows) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def _source_stats(recs: list[Record]) -> dict:
    return {
        "count": len(recs),
        "by_source": dict(Counter(r.source for r in recs)),
        "by_license": dict(Counter(r.license for r in recs)),
    }


def prepare(input_path: str | Path, out_dir: str | Path, seed: int = 20261112, near_dup_threshold: float = 0.85) -> dict:
    input_path, out_dir = Path(input_path), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    kept, rejected = load_and_filter(input_path)
    total_read = len(kept) + len(rejected)
    kept, dups = remove_exact_duplicates(kept)
    rejected_all: list[Rejection] = rejected + dups

    with open(out_dir / "rejected.jsonl", "w", encoding="utf-8", newline="\n") as fh:
        for rej in sorted(rejected_all, key=lambda r: r.line_no):
            fh.write(json.dumps(asdict(rej), ensure_ascii=False) + "\n")

    near = find_near_duplicates(kept, near_dup_threshold)
    with open(out_dir / "near_duplicates_for_review.csv", "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["external_id_a", "external_id_b", "question_similarity", "same_options", "same_context", "reviewer_decision"])
        for p in near:
            writer.writerow([p.a, p.b, p.question_similarity, p.same_options, p.same_context, ""])

    with_ctx = [r for r in kept if r.context]
    no_ctx = [r for r in kept if not r.context]
    splits = split_records(with_ctx, seed=seed)
    leaks = leaked_groups(splits)
    if leaks:
        raise RuntimeError(f"context_leak:{len(leaks)}")

    for name in SPLITS:
        _write_jsonl(out_dir / f"{name}.records.jsonl", (r.to_dict() for r in splits[name]))
        _write_jsonl(out_dir / f"{name}.jsonl", (training_example(r) for r in splits[name]))
    _write_jsonl(out_dir / "no_context.records.jsonl", (r.to_dict() for r in no_ctx))

    nc_sources = sorted({r.source for r in kept if is_noncommercial(r.license)})
    nc_in_train = sorted({r.source for name in SPLITS for r in splits[name] if is_noncommercial(r.license)})
    reasons = Counter(reason.split(":")[0] for rej in rejected_all for reason in rej.reasons)
    manifest = {
        "generated_on": date.today().isoformat(),
        "input": str(input_path.as_posix()),
        "seed": seed,
        "split_ratios": {"train": 0.8, "val": 0.1, "test": 0.1},
        "split_unit": "nhóm context (cùng context → cùng tập); gộp thêm các nhóm có chung thân câu",
        "records_read": total_read,
        "records_rejected": len(rejected_all),
        "rejection_reasons": dict(reasons),
        "records_kept": len(kept),
        "near_duplicate_pairs_listed_not_removed": len(near),
        "no_context_excluded_from_generation_training": len(no_ctx),
        "no_context_by_source": dict(Counter(r.source for r in no_ctx)),
        "splits": {name: _source_stats(splits[name]) for name in SPLITS},
        "distinct_contexts": {name: len({comparison_key(r.context) for r in splits[name]}) for name in SPLITS},
        "answer_position": {name: dict(Counter("ABCD"[r.answer] for r in splits[name])) for name in SPLITS},
        "correct_is_strictly_longest_rate": {
            name: round(sum(longest_is_correct(r) for r in splits[name]) / max(1, len(splits[name])), 4) for name in SPLITS
        },
        "explanation_origin": "Dữ liệu gốc không có lời giải; explanation trong tập huấn luyện là câu trích nguyên văn từ context (extractive), KHÔNG phải lời giải do người viết hoặc duyệt.",
        "human_reviewed": False,
        "verified": False,
        "noncommercial_sources": nc_sources,
        "noncommercial_notice": (
            f"Tập này chứa dữ liệu từ nguồn giấy phép phi thương mại ({', '.join(nc_in_train)}; CC BY-NC 4.0). "
            "Tập huấn luyện, adapter và model gộp từ tập này chỉ được dùng cho mục đích phi thương mại "
            "và phải giữ ghi công nguồn."
        )
        if nc_in_train
        else None,
    }
    with open(out_dir / "manifest.json", "w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return manifest
