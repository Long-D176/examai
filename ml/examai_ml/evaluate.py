"""Bộ đo chất lượng sinh câu hỏi trên endpoint tương thích OpenAI.

Cùng một lệnh dùng cho model gốc và model fine-tune; chỉ đổi --base-url và --model.

Với mỗi context trong tập test: sinh một câu (tối đa 1 + max_retries lần), rồi gọi lần hai
để model tự giải câu đó khi KHÔNG biết đáp án, kèm một câu trích dẫn căn cứ.
"Tự kiểm" và "bám tài liệu" do chính model chấm nên chỉ là tín hiệu, không phải bằng chứng
đúng kiến thức.
"""

from __future__ import annotations

import csv
import json
import re
import statistics
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from .client import ChatClient, ProviderError
from .data import Record, char_ngrams, jaccard
from .prompt import build_distractor_check_messages, build_messages, build_self_check_messages
from .schema import (
    DISTRACTOR_SCHEMA,
    LETTERS,
    OUTPUT_SCHEMA,
    SELF_CHECK_SCHEMA,
    correct_much_longer,
    evidence_found,
    parse_distractor_check,
    parse_generation,
    parse_self_check,
    structure_errors,
    to_candidate_payload,
)
from .text import comparison_key, normalize_text

TRAIN_OVERLAP_THRESHOLD = 0.8
LEXICAL_SUPPORT = 0.6
_WORD = re.compile(r"\w+", re.UNICODE)


@dataclass
class EvalConfig:
    base_url: str
    model: str
    test_path: Path
    train_path: Path
    out_dir: Path
    api_key: str = ""
    report_path: Path | None = None
    limit: int = 0
    max_retries: int = 2
    timeout_s: float = 180.0
    allow_remote: bool = False
    review_csv_rows: int = 50
    temperature: float = 0.7
    label: str = ""


@dataclass
class ItemResult:
    external_id: str
    context: str
    subject: str | None
    difficulty: str | None
    attempts: int = 0
    json_valid_first: bool = False
    json_valid_final: bool = False
    schema_errors: list[str] = field(default_factory=list)
    structure_errors: list[str] = field(default_factory=list)
    payload: dict | None = None
    self_check_answer: str | None = None
    self_check_agrees: bool | None = None
    evidence: str = ""
    evidence_in_context: bool | None = None
    grounded: bool | None = None
    lexical_support: float | None = None
    longest_is_correct: bool | None = None
    correct_much_longer: bool | None = None
    # Phương án sai mà model khẳng định là đúng kèm câu trích có thật (rỗng = chỉ một đáp án đúng)
    distractors_supported: list[str] | None = None
    train_overlap: float = 0.0
    gen_latency_s: float = 0.0
    check_latency_s: float = 0.0
    tokens: int = 0
    provider_error: str | None = None
    schema_mode: bool = False

    @property
    def structure_ok(self) -> bool:
        return self.payload is not None and not self.structure_errors

    def error_category(self) -> str | None:
        if self.provider_error:
            return f"provider:{self.provider_error}"
        if not self.json_valid_final:
            return "invalid_json" if not self.schema_errors or self.schema_errors == ["invalid_json"] else f"schema:{self.schema_errors[0]}"
        if self.structure_errors:
            return f"structure:{self.structure_errors[0]}"
        if self.self_check_answer is None:
            return "self_check_unparsed"
        if not self.self_check_agrees:
            return "self_check_mismatch"
        if self.distractors_supported:
            return "multiple_correct"
        if not self.grounded:
            return "not_grounded"
        return None


def load_records(path: Path) -> list[Record]:
    with open(path, encoding="utf-8") as fh:
        return [Record.from_dict(json.loads(line)) for line in fh if line.strip()]


def one_per_context(records: list[Record]) -> list[Record]:
    seen: set[str] = set()
    out = []
    for r in records:
        if not r.context:
            continue
        key = comparison_key(r.context)
        if key not in seen:
            seen.add(key)
            out.append(r)
    return out


def lexical_support(answer_text: str, context: str) -> float:
    words = [w for w in _WORD.findall(comparison_key(answer_text)) if len(w) > 1]
    if not words:
        return 0.0
    ctx = set(_WORD.findall(comparison_key(context)))
    return sum(w in ctx for w in words) / len(words)


def strictly_longest(options: list[str], answer: int) -> bool:
    lengths = [len(o) for o in options]
    return lengths[answer] == max(lengths) and lengths.count(max(lengths)) == 1


def _percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = max(0, min(len(ordered) - 1, int(round(q * (len(ordered) - 1)))))
    return ordered[k]


def evaluate_item(client: ChatClient, rec: Record, train_grams: list[set[str]], cfg: EvalConfig) -> ItemResult:
    res = ItemResult(rec.external_id, rec.context or "", rec.subject, rec.difficulty)
    messages = build_messages(context=rec.context, subject=rec.subject, topic=rec.topic, difficulty=rec.difficulty)
    obj = None
    try:
        for attempt in range(1 + cfg.max_retries):
            res.attempts = attempt + 1
            out = client.chat(messages, schema=OUTPUT_SCHEMA, temperature=cfg.temperature)
            res.gen_latency_s += out.latency_s
            res.tokens += int(out.usage.get("total_tokens") or 0)
            res.schema_mode = out.used_schema
            obj, errs = parse_generation(out.content)
            if obj is not None:
                res.json_valid_final = True
                res.json_valid_first = attempt == 0
                res.schema_errors = []
                break
            res.schema_errors = errs
        if obj is None:
            return res
        res.structure_errors = structure_errors(obj, rec.context)
        payload = to_candidate_payload(obj)
        res.payload = payload
        res.longest_is_correct = strictly_longest(payload["options"], payload["answer"])
        res.correct_much_longer = correct_much_longer(payload["options"], payload["answer"])
        res.lexical_support = round(lexical_support(payload["options"][payload["answer"]], rec.context or ""), 3)
        q_grams = char_ngrams(payload["question"])
        res.train_overlap = round(max((jaccard(q_grams, g) for g in train_grams), default=0.0), 3)
        if res.structure_errors:
            return res
        check = client.chat(
            build_self_check_messages(context=rec.context, question=payload["question"], options=payload["options"]),
            schema=SELF_CHECK_SCHEMA,
            schema_name="self_check",
            temperature=0.0,
            max_tokens=512,
        )
        res.check_latency_s = check.latency_s
        res.tokens += int(check.usage.get("total_tokens") or 0)
        verdict, _ = parse_self_check(check.content)
        if verdict is None:
            return res
        res.self_check_answer = verdict["answer"]
        res.self_check_agrees = LETTERS.index(verdict["answer"]) == payload["answer"]
        res.evidence = normalize_text(verdict["evidence"])
        res.evidence_in_context = evidence_found(res.evidence, rec.context or "")
        res.grounded = bool(res.self_check_agrees and res.evidence_in_context)
        if not res.self_check_agrees:
            return res
        # Lần gọi thứ ba: từng phương án sai có được tài liệu khẳng định là đúng không.
        res.distractors_supported = []
        for i, option in enumerate(payload["options"]):
            if i == payload["answer"]:
                continue
            out = client.chat(
                build_distractor_check_messages(context=rec.context, question=payload["question"], option=option),
                schema=DISTRACTOR_SCHEMA,
                schema_name="distractor_check",
                temperature=0.0,
                max_tokens=300,
            )
            res.check_latency_s += out.latency_s
            res.tokens += int(out.usage.get("total_tokens") or 0)
            if parse_distractor_check(out.content, rec.context or ""):
                res.distractors_supported.append(LETTERS[i])
    except ProviderError as exc:
        res.provider_error = exc.code
    return res


def summarize(results: list[ItemResult]) -> dict:
    n = len(results)
    valid = [r for r in results if r.json_valid_final]
    structured = [r for r in results if r.structure_ok]
    checked = [r for r in structured if r.self_check_answer is not None]

    def rate(num: int, den: int) -> float | None:
        return round(num / den, 4) if den else None

    positions = Counter(LETTERS[r.payload["answer"]] for r in structured)
    gen_lat = [r.gen_latency_s for r in results if r.attempts]
    total_lat = [r.gen_latency_s + r.check_latency_s for r in results if r.attempts]
    return {
        "items": n,
        "json_valid_first_rate": rate(sum(r.json_valid_first for r in results), n),
        "json_valid_after_retries_rate": rate(len(valid), n),
        "structure_pass_rate": rate(len(structured), n),
        "self_check_agreement": rate(sum(bool(r.self_check_agrees) for r in checked), len(structured)),
        "self_check_unparsed": len(structured) - len(checked),
        "grounded_rate": rate(sum(bool(r.grounded) for r in structured), len(structured)),
        "lexical_support_rate": rate(sum((r.lexical_support or 0) >= LEXICAL_SUPPORT for r in structured), len(structured)),
        "longest_correct_rate": rate(sum(bool(r.longest_is_correct) for r in structured), len(structured)),
        "correct_much_longer_rate": rate(sum(bool(r.correct_much_longer) for r in structured), len(structured)),
        "single_answer_rate": rate(
            sum(r.distractors_supported == [] for r in structured if r.distractors_supported is not None),
            sum(r.distractors_supported is not None for r in structured),
        ),
        "answer_position": {k: rate(positions.get(k, 0), len(structured)) for k in LETTERS},
        "train_overlap_rate": rate(sum(r.train_overlap >= TRAIN_OVERLAP_THRESHOLD for r in valid), len(valid)),
        "latency_gen_median_s": round(statistics.median(gen_lat), 2) if gen_lat else None,
        "latency_gen_p95_s": round(_percentile(gen_lat, 0.95), 2) if gen_lat else None,
        "latency_total_median_s": round(statistics.median(total_lat), 2) if total_lat else None,
        "latency_total_p95_s": round(_percentile(total_lat, 0.95), 2) if total_lat else None,
        "provider_errors": dict(Counter(r.provider_error for r in results if r.provider_error)),
        "error_categories": dict(Counter(c for r in results if (c := r.error_category()))),
        "tokens_total": sum(r.tokens for r in results),
        "schema_mode_used": any(r.schema_mode for r in results),
    }


REVIEW_COLUMNS = [
    "external_id", "context", "question", "A", "B", "C", "D", "answer_declared", "explanation",
    "self_check_answer", "grounded_signal", "requested_difficulty",
    "dung_kien_thuc", "mot_dap_an_dung", "dung_do_kho", "can_sua", "ghi_chu",
]


def write_review_csv(results: list[ItemResult], path: Path, rows: int) -> int:
    chosen = [r for r in results if r.payload is not None][:rows]
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(REVIEW_COLUMNS)
        for r in chosen:
            p = r.payload
            w.writerow([
                r.external_id, r.context, p["question"], *p["options"], LETTERS[p["answer"]], p["explanation"],
                r.self_check_answer or "", "" if r.grounded is None else ("có" if r.grounded else "không"), r.difficulty or "",
                "", "", "", "", "",
            ])
    return len(chosen)


REPO_ROOT = Path(__file__).resolve().parents[2]


def _display_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def _fmt(v) -> str:
    if v is None:
        return "—"
    if isinstance(v, float):
        return f"{v:.1%}" if v <= 1 else f"{v:.2f}"
    return str(v)


def _example_md(r: ItemResult, ctx_chars: int = 400) -> str:
    lines = [f"- **{r.external_id}**" + (f" — lỗi: `{r.error_category()}`" if r.error_category() else "")]
    ctx = r.context if len(r.context) <= ctx_chars else r.context[:ctx_chars] + "…"
    lines.append(f"  - Context: {ctx}")
    if r.payload:
        p = r.payload
        lines.append(f"  - Câu hỏi: {p['question']}")
        for i, o in enumerate(p["options"]):
            mark = " ✔" if i == p["answer"] else ""
            lines.append(f"    - {LETTERS[i]}. {o}{mark}")
        lines.append(f"  - Lời giải: {p['explanation']}")
        if r.self_check_answer:
            lines.append(f"  - Tự kiểm chọn: {r.self_check_answer}; căn cứ có trong context: {'có' if r.evidence_in_context else 'không'}")
    elif r.schema_errors:
        lines.append(f"  - Lỗi schema: {', '.join(r.schema_errors)}")
    return "\n".join(lines)


def run_section_markdown(cfg: EvalConfig, metrics: dict, results: list[ItemResult], run_id: str, started: str, review_rows: int) -> str:
    good = [r for r in results if r.error_category() is None][:5]
    bad: list[ItemResult] = []
    seen_cat: set[str] = set()
    failing = [r for r in results if r.error_category()]
    for r in failing:  # ưu tiên đa dạng loại lỗi
        if r.error_category() not in seen_cat:
            bad.append(r)
            seen_cat.add(r.error_category())
    for r in failing:
        if len(bad) >= 5:
            break
        if r not in bad:
            bad.append(r)
    bad = bad[:5]
    m = metrics
    pos = ", ".join(f"{k} {_fmt(v)}" for k, v in m["answer_position"].items())
    rows = [
        ("JSON hợp lệ ngay lần đầu", _fmt(m["json_valid_first_rate"]), f"trên {m['items']} context"),
        (f"JSON hợp lệ sau tối đa {cfg.max_retries} lần thử lại", _fmt(m["json_valid_after_retries_rate"]), ""),
        ("Đạt cấu trúc", _fmt(m["structure_pass_rate"]), "4 phương án khác nhau, không rỗng, không phương án gộp, có lời giải"),
        ("Tự kiểm đáp án trùng đáp án khai", _fmt(m["self_check_agreement"]), f"trên câu đạt cấu trúc; {m['self_check_unparsed']} lần tự kiểm không parse được tính là không trùng"),
        ("Bám tài liệu (model)", _fmt(m["grounded_rate"]), "tự kiểm trùng VÀ câu trích căn cứ có thật trong context"),
        ("Bám tài liệu (đối chiếu từ)", _fmt(m["lexical_support_rate"]), f"≥{LEXICAL_SUPPORT:.0%} từ của đáp án đúng có trong context"),
        ("Đáp án đúng là phương án dài nhất", _fmt(m["longest_correct_rate"]), "mức ngẫu nhiên 25%"),
        ("Đáp án đúng dài hơn 1,6 lần phương án sai dài nhất", _fmt(m.get("correct_much_longer_rate")), "worker sinh lại các câu này"),
        ("Chỉ một đáp án đúng (kiểm phương án sai)", _fmt(m.get("single_answer_rate")), "trên câu tự kiểm trùng; phương án sai được model khẳng định đúng kèm câu trích có thật → nhiều đáp án"),
        ("Phân bố vị trí đáp án", pos, "mức đều 25% mỗi chữ"),
        ("Gần trùng câu trong tập train", _fmt(m["train_overlap_rate"]), f"Jaccard 3-gram ký tự ≥ {TRAIN_OVERLAP_THRESHOLD}"),
        ("Thời gian sinh (trung vị / p95)", f"{_fmt(m['latency_gen_median_s'])} s / {_fmt(m['latency_gen_p95_s'])} s", "gồm cả lần thử lại"),
        ("Thời gian sinh + tự kiểm (trung vị / p95)", f"{_fmt(m['latency_total_median_s'])} s / {_fmt(m['latency_total_p95_s'])} s", ""),
        ("Lỗi provider", json.dumps(m["provider_errors"], ensure_ascii=False) or "{}", ""),
    ]
    table = "\n".join(["| Chỉ số | Giá trị | Ghi chú |", "|---|---|---|"] + [f"| {a} | {b} | {c} |" for a, b, c in rows])
    cats = "\n".join(f"| `{k}` | {v} |" for k, v in sorted(m["error_categories"].items(), key=lambda kv: -kv[1])) or "| (không có) | 0 |"
    return f"""## Lượt chạy `{run_id}`

| Cấu hình | Giá trị |
|---|---|
| Model | `{cfg.model}` |
| Endpoint | `{cfg.base_url}` |
| Nhãn | {cfg.label or "—"} |
| Ngày chạy | {started} |
| Tập test | `{_display_path(cfg.test_path)}` — một câu cho mỗi context, {m['items']} context |
| Số lần thử lại tối đa | {cfg.max_retries} |
| Nhiệt độ sinh / tự kiểm | {cfg.temperature} / 0.0 |
| response_format json_schema | {"có (endpoint chấp nhận)" if m['schema_mode_used'] else "không (parse chịu lỗi)"} |
| Chế độ suy nghĩ Qwen3 | tắt (`reasoning_effort: none`, `chat_template_kwargs.enable_thinking=false`) |
| Tổng token | {m['tokens_total']} |

{table}

Phân loại lỗi (mỗi câu tính một lỗi đầu tiên):

| Loại lỗi | Số câu |
|---|---|
{cats}

File chấm của người duyệt: `{_display_path(cfg.out_dir / run_id / 'review_50.csv')}` ({review_rows} câu, cột chấm để trống). **Chưa được người duyệt.**

### 5 ví dụ tốt (đạt mọi kiểm tra tự động — vẫn chưa được người duyệt)

{chr(10).join(_example_md(r) for r in good) or "(không có)"}

### 5 ví dụ lỗi

{chr(10).join(_example_md(r) for r in bad) or "(không có)"}
"""


def run_eval(cfg: EvalConfig) -> dict:
    client = ChatClient(cfg.base_url, cfg.model, cfg.api_key, cfg.timeout_s, cfg.allow_remote)
    items = one_per_context(load_records(cfg.test_path))
    if cfg.limit:
        items = items[: cfg.limit]
    train_grams = [char_ngrams(r.question) for r in load_records(cfg.train_path)]
    started = datetime.now().strftime("%Y-%m-%d %H:%M")
    safe_model = re.sub(r"[^A-Za-z0-9._-]+", "-", cfg.model)
    run_id = f"{datetime.now():%Y%m%d-%H%M%S}_{cfg.label + '_' if cfg.label else ''}{safe_model}"
    run_dir = cfg.out_dir / run_id
    run_dir.mkdir(parents=True, exist_ok=True)

    results: list[ItemResult] = []
    with open(run_dir / "results.jsonl", "w", encoding="utf-8", newline="\n") as fh:
        for i, rec in enumerate(items, start=1):
            r = evaluate_item(client, rec, train_grams, cfg)
            results.append(r)
            row = dict(r.__dict__)
            row["error_category"] = r.error_category()
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            fh.flush()
            # Chỉ in tiến độ và mã lỗi, không in nội dung học liệu.
            print(f"[{i}/{len(items)}] {r.external_id} {r.error_category() or 'ok'} {r.gen_latency_s + r.check_latency_s:.1f}s", flush=True)

    metrics = summarize(results)
    review_rows = write_review_csv(results, run_dir / "review_50.csv", cfg.review_csv_rows)
    section = run_section_markdown(cfg, metrics, results, run_id, started, review_rows)
    summary = {"run_id": run_id, "model": cfg.model, "base_url": cfg.base_url, "label": cfg.label, "started": started, "metrics": metrics}
    (run_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (run_dir / "report_section.md").write_text(section, encoding="utf-8")
    if cfg.report_path:
        from .report import write_report

        write_report(cfg.report_path, section)
    return summary
