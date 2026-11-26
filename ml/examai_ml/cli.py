"""Dòng lệnh: `python -m examai_ml prepare|eval`."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def _prepare(args: argparse.Namespace) -> int:
    from .export import prepare

    manifest = prepare(args.input, args.out, seed=args.seed)
    summary = {k: manifest[k] for k in ("records_read", "records_rejected", "records_kept", "no_context_excluded_from_generation_training")}
    summary["splits"] = {k: v["count"] for k, v in manifest["splits"].items()}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


def _eval(args: argparse.Namespace) -> int:
    from .evaluate import EvalConfig, run_eval

    cfg = EvalConfig(
        base_url=args.base_url,
        model=args.model,
        api_key=args.api_key,
        test_path=Path(args.test),
        train_path=Path(args.train),
        out_dir=Path(args.out),
        report_path=Path(args.report) if args.report else None,
        limit=args.limit,
        max_retries=args.max_retries,
        timeout_s=args.timeout,
        allow_remote=args.allow_remote,
        review_csv_rows=args.review_rows,
        temperature=args.temperature,
        label=args.label,
    )
    summary = run_eval(cfg)
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    return 0


def _bundle(args: argparse.Namespace) -> int:
    from .bundle import make_bundle

    print(make_bundle(args.data, args.out))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="examai_ml")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("prepare", help="Chuẩn hoá, lọc, chia tập và xuất tập huấn luyện")
    p.add_argument("--input", default=str(REPO_ROOT / "data" / "mcq_unified.jsonl"))
    p.add_argument("--out", default=str(REPO_ROOT / "data" / "derived" / "ml"))
    p.add_argument("--seed", type=int, default=20261112)
    p.set_defaults(func=_prepare)

    e = sub.add_parser("eval", help="Chạy bộ đo trên endpoint tương thích OpenAI")
    e.add_argument("--base-url", required=True, help="vd http://127.0.0.1:11434/v1")
    e.add_argument("--model", required=True)
    e.add_argument("--api-key", default="")
    e.add_argument("--test", default=str(REPO_ROOT / "data" / "derived" / "ml" / "test.records.jsonl"))
    e.add_argument("--train", default=str(REPO_ROOT / "data" / "derived" / "ml" / "train.records.jsonl"))
    e.add_argument("--out", default=str(REPO_ROOT / "data" / "derived" / "eval"))
    e.add_argument("--report", default=None, help="Ghi báo cáo markdown (vd docs/AI_EVAL_REPORT.md)")
    e.add_argument("--label", default="", help="Nhãn lượt chạy, vd 'baseline' hoặc 'adapter'")
    e.add_argument("--limit", type=int, default=0, help="0 = mọi context trong tập test")
    e.add_argument("--max-retries", type=int, default=2)
    e.add_argument("--timeout", type=float, default=180.0)
    e.add_argument("--temperature", type=float, default=0.7)
    e.add_argument("--review-rows", type=int, default=50)
    e.add_argument("--allow-remote", action="store_true", help="Cho phép URL không phải máy cục bộ")
    e.set_defaults(func=_eval)

    b = sub.add_parser("bundle", help="Đóng gói examai_ml + tập dữ liệu thành zip để tải lên Colab")
    b.add_argument("--data", default=str(REPO_ROOT / "data" / "derived" / "ml"))
    b.add_argument("--out", default=str(REPO_ROOT / "data" / "derived" / "examai_colab_bundle.zip"))
    b.set_defaults(func=_bundle)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
