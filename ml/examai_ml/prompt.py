"""Dựng prompt từ một nơi duy nhất (prompt_spec.json).

Dùng chung cho tập huấn luyện, bộ đo và — về nội dung — worker. Trường rỗng hoặc
`unknown` bị bỏ khỏi prompt (notebook cũ luôn chèn `Mức độ nhận thức: unknown`).
"""

from __future__ import annotations

import json

from .data import UNKNOWN_VALUES
from .schema import LETTERS, load_spec
from .text import normalize_text


def _present(value: object) -> str | None:
    text = normalize_text(value)
    if text.casefold() in UNKNOWN_VALUES:
        return None
    return text


def build_user_prompt(
    *,
    context: str,
    subject: str | None = None,
    topic: str | None = None,
    difficulty: str | None = None,
) -> str:
    spec = load_spec()
    fields = spec["user_fields"]
    lines: list[str] = []
    subj = _present(subject)
    if subj:
        lines.append(f"{fields['subject']}: {subj}")
    top = _present(topic)
    if top:
        lines.append(f"{fields['topic']}: {top}")
    diff = _present(difficulty)
    if diff:
        label = spec["difficulty_labels"].get(diff.lower())
        if label:
            lines.append(f"{fields['difficulty']}: {label}")
    ctx = normalize_text(context, keep_newlines=True)
    if not ctx:
        raise ValueError("context_required")
    parts = []
    if lines:
        parts.append("\n".join(lines))
    guidance = spec["difficulty_instructions"].get(diff.lower()) if diff else None
    if guidance:
        parts.append(guidance)
    parts.append(f"{spec['context_header']}\n{ctx}")
    parts.append(spec["instruction"])
    return "\n\n".join(parts)


def build_messages(**kwargs) -> list[dict]:
    return [
        {"role": "system", "content": load_spec()["system_prompt"]},
        {"role": "user", "content": build_user_prompt(**kwargs)},
    ]


def assistant_target(question: str, options: list[str], answer: int, explanation: str) -> str:
    return json.dumps(
        {"question": question, "options": options, "answer": LETTERS[answer], "explanation": explanation},
        ensure_ascii=False,
    )


def build_self_check_messages(*, context: str, question: str, options: list[str]) -> list[dict]:
    """Lần gọi thứ hai: đưa context, câu hỏi, 4 phương án; KHÔNG đưa đáp án."""
    spec = load_spec()["self_check"]
    opts = "\n".join(f"{LETTERS[i]}. {normalize_text(o)}" for i, o in enumerate(options))
    user = (
        f"{load_spec()['context_header']}\n{normalize_text(context, keep_newlines=True)}\n\n"
        f"CÂU HỎI: {normalize_text(question)}\n{opts}\n\n{spec['instruction']}"
    )
    return [{"role": "system", "content": spec["system_prompt"]}, {"role": "user", "content": user}]


def build_distractor_check_messages(*, context: str, question: str, option: str) -> list[dict]:
    """Lần gọi kiểm phương án sai: hỏi riêng một phương án có được tài liệu khẳng định là đúng không."""
    spec = load_spec()["distractor_check"]
    instruction = spec["instruction"].replace("{question}", normalize_text(question)).replace("{option}", normalize_text(option))
    user = f"{load_spec()['context_header']}\n{normalize_text(context, keep_newlines=True)}\n\n{instruction}"
    return [{"role": "system", "content": spec["system_prompt"]}, {"role": "user", "content": user}]
