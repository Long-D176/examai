"""Chuẩn hoá văn bản và chia chunk.

Sửa hai lỗi của notebook cũ:
- `re.sub(r"\\\\s+", ...)` khớp dấu `\\` + chữ `s` thay vì khoảng trắng. Ở đây dùng `\\s` thật.
- Vòng chunk `start = end - overlap` không dừng khi `end` chạm cuối văn bản.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

# Mọi khoảng trắng Unicode trừ xuống dòng (gồm NBSP, tab, 　 ...).
_INLINE_WS = re.compile(r"[^\S\n]+")
_ANY_WS = re.compile(r"\s+")
_MANY_NEWLINES = re.compile(r"\n{3,}")
_KEEP_CC = {"\n", "\t"}


def _drop_control(text: str) -> str:
    out = []
    for ch in text:
        cat = unicodedata.category(ch)
        if cat == "Cc" and ch not in _KEEP_CC:
            continue
        # Cf: ký tự định dạng vô hình (zero-width space, BOM...) — bỏ.
        if cat == "Cf":
            continue
        out.append(ch)
    return "".join(out)


def normalize_text(value: object, *, keep_newlines: bool = False) -> str:
    """NFC, bỏ ký tự điều khiển, gộp khoảng trắng.

    keep_newlines=True giữ ranh giới đoạn (tối đa một dòng trống) cho context dài.
    """
    if value is None:
        return ""
    text = unicodedata.normalize("NFC", str(value))
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = _drop_control(text)
    if not keep_newlines:
        return _ANY_WS.sub(" ", text).strip()
    lines = [_INLINE_WS.sub(" ", line).strip() for line in text.split("\n")]
    joined = "\n".join(lines)
    return _MANY_NEWLINES.sub("\n\n", joined).strip()


def comparison_key(value: object) -> str:
    """Khoá so sánh: chuẩn hoá + casefold. Dùng cho trùng lặp, không dùng để hiển thị."""
    return normalize_text(value).casefold()


def char_ngrams(text: str, n: int = 3) -> set[str]:
    key = comparison_key(text)
    if len(key) <= n:
        return {key} if key else set()
    return {key[i : i + n] for i in range(len(key) - n + 1)}


def jaccard(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    inter = len(a & b)
    return inter / (len(a) + len(b) - inter) if inter else 0.0


@dataclass(frozen=True)
class Chunk:
    start: int
    end: int
    text: str


def chunk_text(text: str, chunk_size: int, overlap: int = 0) -> list[Chunk]:
    """Chia văn bản thành các đoạn dài tối đa chunk_size, chồng lấn overlap ký tự.

    Bảo đảm dừng: vòng lặp thoát ngay khi end >= len(text) (docs/DATA_AI.md).
    """
    if chunk_size <= 0:
        raise ValueError("chunk_size phải > 0")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap phải trong [0, chunk_size)")
    chunks: list[Chunk] = []
    n = len(text)
    if n == 0:
        return chunks
    start = 0
    while True:
        end = min(start + chunk_size, n)
        piece = text[start:end]
        if piece.strip():
            chunks.append(Chunk(start, end, piece))
        if end >= n:
            break
        start = end - overlap
    return chunks
