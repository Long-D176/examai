"""Đóng gói gói `examai_ml` + tập dữ liệu đã chia để tải lên Colab (một file zip)."""

from __future__ import annotations

import zipfile
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
DATA_FILES = [
    "train.jsonl", "val.jsonl", "test.jsonl",
    "train.records.jsonl", "val.records.jsonl", "test.records.jsonl",
    "manifest.json",
]


def make_bundle(data_dir: str | Path, out_path: str | Path) -> Path:
    data_dir, out_path = Path(data_dir), Path(out_path)
    missing = [name for name in DATA_FILES if not (data_dir / name).exists()]
    if missing:
        raise FileNotFoundError(f"Thiếu {missing}; chạy `python -m examai_ml prepare` trước")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(PACKAGE_DIR.rglob("*")):
            if path.is_file() and "__pycache__" not in path.parts:
                zf.write(path, Path("examai_ml") / path.relative_to(PACKAGE_DIR))
        for name in DATA_FILES:
            zf.write(data_dir / name, Path("data") / name)
    return out_path
