"""Chia train/val/test theo nhóm context, có seed cố định.

Mọi câu dùng chung một context nằm trong cùng một tập. Câu không có context được
nhóm theo nguồn + chủ đề (môn nếu thiếu chủ đề). Ngoài ra các nhóm có chung một thân
câu (sau chuẩn hoá) được gộp lại, để cùng một câu hỏi không xuất hiện ở hai tập.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict

from .data import Record
from .text import comparison_key

SPLITS = ("train", "val", "test")


def base_group(rec: Record) -> str:
    if rec.context:
        # Chỉ nhóm ID để chia tập dữ liệu, không dùng cho bảo mật/xác thực.
        return "ctx:" + hashlib.sha1(comparison_key(rec.context).encode("utf-8"), usedforsecurity=False).hexdigest()  # nosemgrep: python.lang.security.insecure-hash-algorithms.insecure-hash-algorithm-sha1
    return f"noctx:{rec.source}|{(rec.topic or rec.subject or '').casefold()}"


class _UnionFind:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, x: str) -> str:
        self.parent.setdefault(x, x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            # Gốc ổn định theo thứ tự chữ, để kết quả không phụ thuộc thứ tự duyệt.
            lo, hi = sorted((ra, rb))
            self.parent[hi] = lo


def group_records(records: list[Record]) -> dict[str, list[Record]]:
    uf = _UnionFind()
    by_question: dict[str, str] = {}
    for rec in records:
        g = base_group(rec)
        uf.find(g)
        q = comparison_key(rec.question)
        if q in by_question:
            uf.union(g, by_question[q])
        else:
            by_question[q] = g
    groups: dict[str, list[Record]] = defaultdict(list)
    for rec in records:
        groups[uf.find(base_group(rec))].append(rec)
    return dict(groups)


def _order_key(seed: int, group: str) -> str:
    return hashlib.sha256(f"{seed}:{group}".encode("utf-8")).hexdigest()


def split_records(
    records: list[Record], ratios: tuple[float, float, float] = (0.8, 0.1, 0.1), seed: int = 20261112
) -> dict[str, list[Record]]:
    """Gán từng nhóm vào tập đang thiếu nhiều nhất so với chỉ tiêu (theo số câu).

    Thứ tự nhóm là hash(seed, khoá nhóm) nên tất định, không phụ thuộc PYTHONHASHSEED.
    """
    if abs(sum(ratios) - 1.0) > 1e-9 or any(r < 0 for r in ratios):
        raise ValueError("ratios phải không âm và cộng lại bằng 1")
    groups = group_records(records)
    total = sum(len(v) for v in groups.values())
    targets = {name: ratio * total for name, ratio in zip(SPLITS, ratios)}
    out: dict[str, list[Record]] = {name: [] for name in SPLITS}
    # Nhóm lớn xếp trước để không làm lệch tỷ lệ ở cuối; trong cùng kích thước thì theo hash.
    ordered = sorted(groups, key=lambda g: (-len(groups[g]), _order_key(seed, g)))
    for g in ordered:
        deficit = {name: targets[name] - len(out[name]) for name in SPLITS if targets[name] > 0}
        name = max(deficit, key=lambda n: (deficit[n] / targets[n], -SPLITS.index(n)))
        out[name].extend(groups[g])
    for name in SPLITS:
        out[name].sort(key=lambda r: r.line_no)
    return out


def leaked_groups(splits: dict[str, list[Record]]) -> dict[str, set[str]]:
    """Trả về các khoá context / thân câu xuất hiện ở hơn một tập (rỗng nếu không rò)."""
    seen: dict[str, set[str]] = defaultdict(set)
    for name, recs in splits.items():
        for rec in recs:
            seen[base_group(rec)].add(name)
            seen["q:" + comparison_key(rec.question)].add(name)
    return {k: v for k, v in seen.items() if len(v) > 1}
