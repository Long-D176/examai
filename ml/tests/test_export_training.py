import json

import pytest
from conftest import raw

from examai_ml.export import evidence_sentence, is_noncommercial, prepare
from examai_ml.training import adapter_wins, assert_no_truncation, choose_max_length, to_prompt_completion


def _dataset(write_jsonl):
    rows = []
    for c in range(40):
        for k in range(2):
            rows.append(raw(id=f"c{c}k{k}", question=f"Câu {c}-{k}?", context=f"Đoạn {c}. Ý chính số {c} là X{c}.", options=[f"X{c}", f"Y{c}", f"Z{c}", f"W{c}{k}"], correct_answer=0, correct_answer_label="A"))
    for n in range(5):
        rows.append(raw(id=f"nc{n}", question=f"Không ngữ cảnh {n}?", context="", source="vudang449/AIO-2025-Vietnamese-ML-DS", license="CC-BY-NC-4.0"))
    rows.append(raw(id="dup", question="Câu 0-0?", context="Đoạn 0. Ý chính số 0 là X0.", options=["X0", "Y0", "Z0", "W00"], correct_answer=0, correct_answer_label="A"))
    rows.append(raw(id="bad", question=""))
    return write_jsonl(rows)


def test_prepare_outputs(write_jsonl, tmp_path):
    out = tmp_path / "out"
    m = prepare(_dataset(write_jsonl), out, seed=11)
    assert m["records_read"] == 87 and m["records_rejected"] == 2
    assert m["rejection_reasons"] == {"empty_question": 1, "exact_duplicate_of": 1}
    assert m["no_context_excluded_from_generation_training"] == 5
    assert sum(s["count"] for s in m["splits"].values()) == 80
    # Câu không có context không vào tập huấn luyện sinh câu.
    for name in ("train", "val", "test"):
        for line in open(out / f"{name}.jsonl", encoding="utf-8"):
            ex = json.loads(line)
            assert ex["meta"]["external_id"].startswith("c")
            assert [x["role"] for x in ex["messages"]] == ["system", "user", "assistant"]
            target = json.loads(ex["messages"][-1]["content"])
            assert target["answer"] in "ABCD" and len(target["options"]) == 4 and target["explanation"]
    rejected = [json.loads(line) for line in open(out / "rejected.jsonl", encoding="utf-8")]
    assert {r["external_id"] for r in rejected} == {"dup", "bad"}
    assert (out / "near_duplicates_for_review.csv").exists()
    assert m["human_reviewed"] is False and m["verified"] is False
    # NC chỉ nằm ở phần không context nên tập huấn luyện không mang ràng buộc NC.
    assert m["noncommercial_sources"] == ["vudang449/AIO-2025-Vietnamese-ML-DS"]
    assert m["noncommercial_notice"] is None


def test_noncommercial_notice_when_nc_in_training(write_jsonl, tmp_path):
    rows = [raw(id=f"n{i}", question=f"Q{i}?", context=f"ctx {i}", license="CC-BY-NC-4.0", source="nc/src") for i in range(20)]
    m = prepare(write_jsonl(rows), tmp_path / "o")
    assert "phi thương mại" in m["noncommercial_notice"] and "nc/src" in m["noncommercial_notice"]


def test_is_noncommercial():
    assert is_noncommercial("CC-BY-NC-4.0") and not is_noncommercial("CC-BY-4.0")


def test_evidence_sentence_picks_supporting_sentence():
    ctx = "Hệ điều hành quản lý tài nguyên. TLS bắt đầu bằng thông điệp ClientHello chứa danh sách bộ mã hoá. Chứng chỉ do máy chủ gửi."
    assert "ClientHello" in evidence_sentence(ctx, "Máy khách gửi gì đầu tiên trong TLS?", "Thông điệp ClientHello")


def fake_template(messages, tokenize=False, add_generation_prompt=False, enable_thinking=True):
    assert tokenize is False and add_generation_prompt and enable_thinking is False
    body = "".join(f"<{m['role']}>{m['content']}" for m in messages)
    return body + "<assistant><think></think>"


def test_prompt_completion_split_only_assistant_in_completion():
    ex = {"messages": [{"role": "system", "content": "S"}, {"role": "user", "content": "U"}, {"role": "assistant", "content": '{"a":1}'}]}
    pc = to_prompt_completion(ex, fake_template, "<eos>")
    assert pc["completion"] == '{"a":1}<eos>'
    assert '{"a":1}' not in pc["prompt"]


def test_prompt_completion_requires_assistant_last():
    with pytest.raises(ValueError):
        to_prompt_completion({"messages": [{"role": "user", "content": "U"}]}, fake_template, "")


# --- Hồi quy: max_length=768 trong khi mẫu dài 1.212 token cắt mất câu trả lời ---
def test_choose_max_length_covers_longest_example():
    lengths = [300, 500, 1212, 640]
    plan = choose_max_length(lengths, cap=2048)
    assert plan.max_length >= 1212 and plan.dropped_indices == []
    assert_no_truncation(lengths, plan.max_length)


def test_choose_max_length_drops_over_cap_instead_of_truncating():
    plan = choose_max_length([300, 500, 4000], cap=1024)
    assert plan.dropped_indices == [2] and plan.max_length == 512
    with pytest.raises(AssertionError):
        assert_no_truncation([300, 500, 4000], 768)


def test_adapter_decision_rule():
    base = {"self_check_agreement": 0.6, "grounded_rate": 0.5, "longest_correct_rate": 0.40}
    good = {"self_check_agreement": 0.7, "grounded_rate": 0.6, "longest_correct_rate": 0.35}
    assert adapter_wins(base, good)[0]
    worse_len = {**good, "longest_correct_rate": 0.5}
    assert not adapter_wins(base, worse_len)[0]
    tie = {**good, "grounded_rate": 0.5}
    assert not adapter_wins(base, tie)[0]
