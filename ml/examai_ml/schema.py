"""Schema đầu ra của model, parse chịu lỗi và luật cấu trúc.

Định nghĩa một lần trong prompt_spec.json; worker TypeScript đọc cùng file đó.
Model trả `answer` là chữ cái A–D; adapter chuyển sang chỉ số 0–3.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from .text import char_ngrams, comparison_key, jaccard, normalize_text

SPEC_PATH = Path(__file__).with_name("prompt_spec.json")


@lru_cache(maxsize=1)
def load_spec() -> dict:
    with open(SPEC_PATH, encoding="utf-8") as fh:
        return json.load(fh)


LETTERS: list[str] = load_spec()["answer_letters"]
OUTPUT_SCHEMA: dict = load_spec()["output_schema"]
SELF_CHECK_SCHEMA: dict = load_spec()["self_check"]["output_schema"]
_CATCH_ALL = [re.compile(p, re.IGNORECASE) for p in load_spec()["catch_all_patterns"]]

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_THINK_OPEN = re.compile(r"<think>.*", re.DOTALL | re.IGNORECASE)
_FENCE = re.compile(r"```(?:json|JSON)?\s*(.*?)```", re.DOTALL)


def has_catch_all(option: str) -> bool:
    key = comparison_key(option).rstrip(".!")
    return any(p.search(key) for p in _CATCH_ALL)


def strip_wrappers(text: str) -> str:
    """Bỏ khối <think>, rào markdown; trả phần văn bản còn lại."""
    text = _THINK_BLOCK.sub("", text)
    # Khối <think> chưa đóng (bị cắt max_tokens) thì phía sau không có JSON dùng được.
    if "<think>" in text.lower():
        text = _THINK_OPEN.sub("", text)
    fence = _FENCE.search(text)
    if fence:
        text = fence.group(1)
    return text.strip()


def extract_json_object(text: str) -> Any:
    """Tìm đối tượng JSON đầu tiên parse được trong văn bản."""
    text = strip_wrappers(text)
    decoder = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != "{":
            continue
        try:
            obj, _ = decoder.raw_decode(text, i)
        except json.JSONDecodeError:
            continue
        return obj
    raise ValueError("no_json_object")


def schema_errors(obj: Any) -> list[str]:
    """Kiểm schema đầu ra (question, options[4], answer A–D, explanation)."""
    if not isinstance(obj, dict):
        return ["not_object"]
    errors: list[str] = []
    allowed = set(OUTPUT_SCHEMA["properties"])
    for key in OUTPUT_SCHEMA["required"]:
        if key not in obj:
            errors.append(f"missing_{key}")
    if set(obj) - allowed:
        errors.append("extra_keys")
    if "question" in obj and not isinstance(obj["question"], str):
        errors.append("question_not_string")
    if "options" in obj:
        opts = obj["options"]
        if not isinstance(opts, list) or len(opts) != 4 or not all(isinstance(o, str) for o in opts):
            errors.append("options_not_4_strings")
    if "answer" in obj and (not isinstance(obj["answer"], str) or obj["answer"].strip().upper() not in LETTERS):
        errors.append("answer_not_letter")
    if "explanation" in obj and not isinstance(obj["explanation"], str):
        errors.append("explanation_not_string")
    return errors


_OPTION_LABEL = re.compile(r"^\(?([A-Da-d])\s*[.):]\s*")


def strip_option_labels(options: list[str]) -> list[str]:
    """Bỏ nhãn "A. ", "B) ", "(C) "… mà model tự chèn vào đầu phương án.

    Chỉ bỏ khi CẢ BỐN phương án có nhãn đúng thứ tự A, B, C, D; nếu không, giữ nguyên
    (một phương án tự nhiên bắt đầu bằng "A." không bị cắt nhầm). Baseline qwen3:4b: 4/86 câu.
    """
    normalized = [normalize_text(o) for o in options]
    matches = [_OPTION_LABEL.match(o) for o in normalized]
    if len(normalized) == 4 and all(m and m.group(1).upper() == LETTERS[i] for i, m in enumerate(matches)):
        return [o[m.end():].strip() for o, m in zip(normalized, matches)]
    return normalized


_COLON = re.compile(r"(\w+)\W{0,2}:\s+\W{0,2}(\w+)")
_WORDS = re.compile(r"\w+")
_COLON_INWORD = re.compile(r"(\w+):(\w+)")
_SPLIT_SEPARATORS = {" ", ".", "-", " .", ". "}


def has_copy_corruption(text: str, context: str) -> bool:
    """Phát hiện đoạn chép từ tài liệu bị chèn ": " (lỗi của qwen3:4b khi chép tiếng Việt).

    Ví dụ: tài liệu "hệ điều hành" → model viết "hệ điều: hành"; "(ECC)" → "(E: ECC)";
    "Pentium" → "Pent: Đầu tiên". Với mỗi "X: Y" mà tài liệu không có "X:", báo lỗi khi
    (a) tài liệu có một từ bắt đầu bằng X và Y là chính từ đó hoặc một trong 3 từ ngay sau nó, hoặc
    (b) X không phải một từ của tài liệu nhưng là phần đầu của một từ trong tài liệu.
    Đo trên 1.078 câu do người viết trong dữ liệu gốc: không báo nhầm câu nào (xem test).
    """
    ctx = comparison_key(context)
    if not ctx:
        return False
    words = _WORDS.findall(ctx)
    vocab = set(words)
    for m in _COLON.finditer(comparison_key(text)):
        left, right = m.group(1), m.group(2)
        # Bỏ qua nhãn số ("Bước 4: …") và ký hiệu một chữ cái ("quan hệ: S, P") — hay gặp trong câu hợp lệ.
        if left.isdigit() or len(right) < 2:
            continue
        if re.search(re.escape(left) + r"\W{0,2}:", ctx):
            continue
        # Counted enumeration: "hai pha: pha mở rộng"; preserve "Truy: truy".
        before = _WORDS.findall(comparison_key(text)[:m.start()])
        count = before[-1] if before else ""
        if (left == right and re.fullmatch(r"hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|[2-9][0-9]*", count)
                and any(w == count and words[k + 1:k + 2] == [left] for k, w in enumerate(words))):
            continue
        for k, w in enumerate(words):
            if w.startswith(left) and right in words[k : k + 4]:
                return True
        if len(left) >= 2 and left not in vocab and any(w.startswith(left) for w in vocab):
            return True
    # (c) Dấu hai chấm chèn giữa một từ, không có dấu cách: "(E:CC)" từ "(ECC)".
    for m in _COLON_INWORD.finditer(comparison_key(text)):
        left, right = m.group(1), m.group(2)
        if not left.isdigit() and f"{left}:{right}" not in ctx and left + right in vocab:
            return True
    # (d) Một từ của tài liệu bị tách bằng dấu cách/chấm/gạch: "FAT1.6" từ "FAT16", "P aaS" từ "PaaS".
    t = comparison_key(text)
    tokens = list(_WORDS.finditer(t))
    for a, b in zip(tokens, tokens[1:]):
        if t[a.end() : b.start()] not in _SPLIT_SEPARATORS:
            continue
        joined = a.group(0) + b.group(0)
        if joined in vocab and t[a.start() : b.end()] not in ctx and (a.group(0) not in vocab or b.group(0) not in vocab):
            return True
    return False


def has_truncated_option(question: str, options: list[str]) -> bool:
    keys = [comparison_key(o) for o in options]
    return any(len(option.split(" ")) >= 4 and sum(
        text.startswith(option + " ") and len(text) >= 2 * len(option)
        for text in [comparison_key(question), *[o for j, o in enumerate(keys) if j != i]]
    ) >= 2 for i, option in enumerate(keys))


def structure_errors(obj: dict, context: str | None = None) -> list[str]:
    """Luật cấu trúc sau khi đúng schema: không rỗng, 4 phương án khác nhau, không phương án gộp,
    không có đoạn chép từ tài liệu bị hỏng (khi biết context)."""
    errors: list[str] = []
    if not normalize_text(obj["question"]):
        errors.append("empty_question")
    options = strip_option_labels(obj["options"])
    if any(not o for o in options):
        errors.append("empty_option")
    elif len({comparison_key(o) for o in options}) != 4:
        errors.append("duplicate_options")
    if any(has_catch_all(o) for o in options):
        errors.append("catch_all_option")
    if not normalize_text(obj.get("explanation", "")):
        errors.append("empty_explanation")
    if context and any(has_copy_corruption(t, context) for t in [obj["question"], *obj["options"], obj.get("explanation", "")]):
        errors.append("copy_corruption")
    if has_truncated_option(obj["question"], options):
        errors.append("truncated_option")
    return errors


def letter_to_index(letter: str) -> int:
    return LETTERS.index(letter.strip().upper())


def index_to_letter(index: int) -> str:
    return LETTERS[index]


def parse_generation(text: str) -> tuple[dict | None, list[str]]:
    """Parse đầu ra sinh câu: trả (obj, lỗi schema). obj None nếu không parse được."""
    try:
        obj = extract_json_object(text)
    except ValueError:
        return None, ["invalid_json"]
    errs = schema_errors(obj)
    return (obj if not errs else None), errs


def to_candidate_payload(obj: dict) -> dict:
    """Adapter sang payload ứng viên của worker: answer là chỉ số 0–3."""
    return {
        "question": normalize_text(obj["question"]),
        "options": strip_option_labels(obj["options"]),
        "answer": letter_to_index(obj["answer"]),
        "explanation": normalize_text(obj.get("explanation", "")),
    }


def parse_self_check(text: str) -> tuple[dict | None, list[str]]:
    try:
        obj = extract_json_object(text)
    except ValueError:
        return None, ["invalid_json"]
    if not isinstance(obj, dict):
        return None, ["not_object"]
    ans = obj.get("answer")
    if not isinstance(ans, str) or ans.strip().upper() not in LETTERS:
        return None, ["answer_not_letter"]
    ev = obj.get("evidence", "")
    return {"answer": ans.strip().upper(), "evidence": ev if isinstance(ev, str) else ""}, []


DISTRACTOR_SCHEMA: dict = load_spec()["distractor_check"]["output_schema"]
EVIDENCE_CONTAINMENT = 0.9


def evidence_found(evidence: str, context: str) -> bool:
    """Câu trích có thật sự nằm trong context không (so n-gram ký tự, chịu sai khác nhỏ)."""
    ev = normalize_text(evidence)
    if len(ev) < 8:
        return False
    if comparison_key(ev) in comparison_key(context):
        return True
    ev_grams = char_ngrams(ev, 4)
    ctx_grams = char_ngrams(context, 4)
    return bool(ev_grams) and len(ev_grams & ctx_grams) / len(ev_grams) >= EVIDENCE_CONTAINMENT


def parse_distractor_check(text: str, context: str) -> bool | None:
    """True nếu model khẳng định phương án sai là đúng VÀ câu trích có thật trong context.

    None nếu không parse được (không coi là lỗi của câu hỏi).
    """
    try:
        obj = extract_json_object(text)
    except ValueError:
        return None
    if not isinstance(obj, dict) or not isinstance(obj.get("dung"), bool):
        return None
    trich = obj.get("trich") if isinstance(obj.get("trich"), str) else ""
    return bool(obj["dung"] and evidence_found(trich, context))


def correct_much_longer(options: list[str], answer: int) -> bool:
    """Đáp án đúng dài hơn length_ratio_max lần phương án sai dài nhất (học sinh đoán được theo độ dài)."""
    lengths = [len(normalize_text(o)) for o in options]
    others = [n for i, n in enumerate(lengths) if i != answer]
    return bool(others) and lengths[answer] > load_spec()["length_ratio_max"] * max(others)


def is_near_duplicate(question: str, answer_text: str, existing: list[tuple[str, str]]) -> bool:
    """Gần trùng một câu đã sinh trong cùng job: cùng đáp án đúng và thân câu giống >= same_answer_jaccard,
    hoặc thân câu giống >= any_jaccard (Jaccard 3-gram ký tự)."""
    cfg = load_spec()["near_duplicate"]
    grams = char_ngrams(question)
    key = comparison_key(answer_text)
    for q, a in existing:
        sim = jaccard(grams, char_ngrams(q))
        if sim >= cfg["any_jaccard"] or (sim >= cfg["same_answer_jaccard"] and comparison_key(a) == key):
            return True
    return False
