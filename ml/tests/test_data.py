from conftest import raw, rec

from examai_ml.data import (
    find_near_duplicates,
    load_and_filter,
    normalize_record,
    remove_exact_duplicates,
)


def test_normalize_keeps_provenance_and_drops_unknown():
    r, reasons = normalize_record(raw(id="abc", difficulty="unknown", bloom_level="unknown", topic=""))
    assert reasons == []
    assert (r.external_id, r.source, r.license) == ("abc", "p-storm/ViCS-MCQ", "CC-BY-4.0")
    assert r.difficulty is None and r.bloom_level is None and r.topic is None


def test_normalize_never_keeps_verified_true():
    r, _ = normalize_record(raw(verified=True, review_status="APPROVE"))
    assert r.verified is False


def test_structural_reasons():
    cases = {
        "empty_question": raw(question="   "),
        "options_not_4": raw(options=["a", "b", "c"]),
        "empty_option": raw(options=["a", " ", "c", "d"]),
        "duplicate_options": raw(options=["Một", "một ", "Ba", "Bốn"]),
        "answer_out_of_range": raw(correct_answer=4),
        "answer_label_mismatch": raw(correct_answer=1, correct_answer_label="C"),
        "catch_all_option": raw(options=["Một", "Hai", "Ba", "Tất cả các đáp án trên đều đúng"]),
        "missing_license": raw(license=""),
    }
    for reason, row in cases.items():
        r, reasons = normalize_record(row)
        assert r is None and reason in reasons, reason


def test_bool_answer_rejected():
    _, reasons = normalize_record(raw(correct_answer=True))
    assert "answer_out_of_range" in reasons


def test_load_logs_every_rejection_with_reason(write_jsonl):
    path = write_jsonl([raw(id="ok"), "{not json", raw(id="bad", question="")])
    kept, rejected = load_and_filter(path)
    assert [r.external_id for r in kept] == ["ok"]
    assert sorted((x.line_no, tuple(x.reasons)) for x in rejected) == [(2, ("invalid_json",)), (3, ("empty_question",))]


def test_exact_duplicate_requires_same_options_and_context():
    a = rec(1, context="C1", question="Q?", options=["w", "x", "y", "z"])
    same = rec(2, context="C1 ", question="q?", options=["z", "y", "x", "w"], answer=3)
    other_ctx = rec(3, context="C2", question="Q?", options=["w", "x", "y", "z"])
    other_opts = rec(4, context="C1", question="Q?", options=["w", "x", "y", "k"])
    kept, dups = remove_exact_duplicates([a, same, other_ctx, other_opts])
    # Hồi quy: không gộp hai câu chỉ vì thân câu giống nhau.
    assert [r.external_id for r in kept] == ["r1", "r3", "r4"]
    assert len(dups) == 1 and dups[0].reasons[0].startswith("exact_duplicate_of:r1")


def test_conflicting_duplicate_flagged():
    a = rec(1, question="Q?", options=["w", "x", "y", "z"], answer=0)
    b = rec(2, question="Q?", options=["w", "x", "y", "z"], answer=2)
    _, dups = remove_exact_duplicates([a, b])
    assert dups[0].reasons[0].startswith("conflicting_duplicate_of:r1")


def test_near_duplicates_listed_not_removed():
    recs = [
        rec(1, question="Giao thức TLS dùng để làm gì trong mạng máy tính?"),
        rec(2, question="Giao thức TLS dùng để làm gì trong mạng máy tính ?", context="khác"),
        rec(3, question="Hệ điều hành là gì?"),
    ]
    before = list(recs)
    pairs = find_near_duplicates(recs, 0.85)
    assert recs == before
    assert [(p.a, p.b, p.same_context) for p in pairs] == [("r1", "r2", False)]
