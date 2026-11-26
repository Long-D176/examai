"""Ghi phần kết quả lượt chạy vào docs/AI_EVAL_REPORT.md giữa hai mốc, giữ nguyên phần viết tay."""

from __future__ import annotations

from pathlib import Path

BEGIN = "<!-- EVAL-RUN:BEGIN (sinh tự động bởi `python -m examai_ml eval --report`) -->"
END = "<!-- EVAL-RUN:END -->"


def write_report(path: Path, section: str) -> None:
    block = f"{BEGIN}\n\n{section.strip()}\n\n{END}"
    if path.exists():
        text = path.read_text(encoding="utf-8")
        if BEGIN in text and END in text:
            head, rest = text.split(BEGIN, 1)
            _, tail = rest.split(END, 1)
            path.write_text(head + block + tail, encoding="utf-8")
            return
        path.write_text(text.rstrip() + "\n\n" + block + "\n", encoding="utf-8")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"# Báo cáo đánh giá AI sinh câu hỏi\n\n{block}\n", encoding="utf-8")
