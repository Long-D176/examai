import random

from conftest import SOURCE_JSONL, rec, requires_bank

from examai_ml.data import load_and_filter, remove_exact_duplicates
from examai_ml.split import base_group, leaked_groups, split_records


def _synthetic():
    out = []
    i = 0
    for c in range(120):
        for _ in range(1 + c % 4):  # 1–4 câu mỗi context
            i += 1
            out.append(rec(i, context=f"context số {c}"))
    for _ in range(15):
        i += 1
        out.append(rec(i, context=None, topic="t"))
    return out


def _ids(splits):
    return {k: [r.external_id for r in v] for k, v in splits.items()}


# --- Hồi quy: notebook cũ chia ngẫu nhiên theo từng câu ---
def test_no_context_leak_between_splits():
    splits = split_records(_synthetic(), seed=1)
    assert leaked_groups(splits) == {}
    where = {}
    for name, recs in splits.items():
        for r in recs:
            assert where.setdefault(base_group(r), name) == name


def test_shared_question_stem_stays_in_one_split():
    recs = _synthetic()
    recs.append(rec(9001, context="ctx riêng A", question="Câu chung?"))
    recs.append(rec(9002, context="ctx riêng B", question="câu  chung?"))
    splits = split_records(recs, seed=3)
    homes = {name for name, rs in splits.items() for r in rs if r.external_id in {"r9001", "r9002"}}
    assert len(homes) == 1


def test_split_deterministic_and_order_independent():
    recs = _synthetic()
    a = split_records(recs, seed=7)
    shuffled = list(recs)
    random.Random(0).shuffle(shuffled)
    b = split_records(shuffled, seed=7)
    assert _ids(a) == _ids(b)


def test_seed_changes_assignment():
    recs = _synthetic()
    assert _ids(split_records(recs, seed=1)) != _ids(split_records(recs, seed=2))


def test_ratios_roughly_respected():
    splits = split_records(_synthetic(), seed=5)
    total = sum(len(v) for v in splits.values())
    assert abs(len(splits["train"]) / total - 0.8) < 0.05
    assert len(splits["val"]) > 0 and len(splits["test"]) > 0


def test_no_context_grouped_by_source_and_topic():
    a = rec(1, context=None, source="s1", topic="t1")
    b = rec(2, context=None, source="s1", topic="T1")
    c = rec(3, context=None, source="s2", topic="t1")
    assert base_group(a) == base_group(b) != base_group(c)


@requires_bank
def test_real_dataset_has_no_leak():
    kept, _ = load_and_filter(SOURCE_JSONL)
    kept, _ = remove_exact_duplicates(kept)
    splits = split_records([r for r in kept if r.context])
    assert leaked_groups(splits) == {}
    assert all(len(v) for v in splits.values())
