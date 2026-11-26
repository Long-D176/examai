import csv
import json

import pytest
from conftest import rec
from fake_server import FakeServer, completion

from examai_ml.client import ChatClient, ProviderError, RemoteEndpointRefused, is_local_url
from examai_ml.evaluate import EvalConfig, evidence_found, lexical_support, run_eval, strictly_longest
from examai_ml.report import BEGIN, END
from examai_ml.schema import load_spec

CTX = "Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi. Máy chủ trả lời bằng ServerHello."
GOOD = {
    "question": "Thông điệp đầu tiên máy khách gửi trong TLS là gì?",
    "options": ["ServerHello", "ClientHello", "Finished", "Certificate"],
    "answer": "B",
    "explanation": "Tài liệu nêu TLS bắt đầu bằng ClientHello.",
}
CHECK_OK = {"answer": "B", "evidence": "Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi."}


def is_self_check(body):
    return body["messages"][0]["content"] == load_spec()["self_check"]["system_prompt"]


def is_distractor(body):
    return body["messages"][0]["content"] == load_spec()["distractor_check"]["system_prompt"]


NOT_SUPPORTED = completion(json.dumps({"dung": False, "trich": ""}))


def _files(tmp_path, n=3):
    test = tmp_path / "test.records.jsonl"
    train = tmp_path / "train.records.jsonl"
    with open(test, "w", encoding="utf-8") as fh:
        for i in range(n):
            fh.write(json.dumps(rec(i, context=CTX + f" Đoạn {i}.").to_dict(), ensure_ascii=False) + "\n")
        # Trùng context với câu 0 → chỉ lấy một câu cho mỗi context.
        fh.write(json.dumps(rec(99, context=CTX + " Đoạn 0.").to_dict(), ensure_ascii=False) + "\n")
    with open(train, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(rec(500, question=GOOD["question"]).to_dict(), ensure_ascii=False) + "\n")
    return test, train


def _cfg(server, tmp_path, **kw):
    test, train = _files(tmp_path)
    return EvalConfig(base_url=server.base_url, model="fake", test_path=test, train_path=train, out_dir=tmp_path / "eval", timeout_s=5, **kw)


def test_happy_path_metrics_and_outputs(tmp_path):
    def responder(body):
        if is_distractor(body):
            return NOT_SUPPORTED
        return completion(json.dumps(CHECK_OK if is_self_check(body) else GOOD, ensure_ascii=False))

    with FakeServer(responder) as s:
        report = tmp_path / "REPORT.md"
        report.write_text(f"# Tiêu đề viết tay\n\n{BEGIN}\ncũ\n{END}\n\nPhần cuối viết tay\n", encoding="utf-8")
        summary = run_eval(_cfg(s, tmp_path, report_path=report))
        gen_bodies = [b for b in s.requests if not is_self_check(b) and not is_distractor(b)]
        distractor_bodies = [b for b in s.requests if is_distractor(b)]
        check_bodies = [b for b in s.requests if is_self_check(b)]

    m = summary["metrics"]
    assert m["items"] == 3
    assert m["json_valid_first_rate"] == 1.0 and m["structure_pass_rate"] == 1.0
    assert m["self_check_agreement"] == 1.0 and m["grounded_rate"] == 1.0
    assert m["answer_position"]["B"] == 1.0
    assert m["train_overlap_rate"] == 1.0  # câu sinh ra trùng câu train
    assert m["schema_mode_used"] is True
    # Thinking tắt và json_schema được gửi.
    assert all(b["reasoning_effort"] == "none" and b["response_format"]["type"] == "json_schema" for b in s.requests)
    # Tự kiểm KHÔNG chứa đáp án đã khai hay lời giải.
    for b in check_bodies:
        text = json.dumps(b, ensure_ascii=False)
        assert GOOD["explanation"] not in text and '"answer": "B"' not in text
    assert len(gen_bodies) == 3
    assert len(distractor_bodies) == 9  # 3 phương án sai x 3 câu
    assert m["single_answer_rate"] == 1.0
    # Mỗi lần kiểm phương án sai chỉ đưa một phương án, không có đáp án đã khai.
    assert all("Phương án cần xét" in b["messages"][1]["content"] and "ClientHello\"" not in b["messages"][1]["content"] for b in distractor_bodies)
    text = report.read_text(encoding="utf-8")
    assert text.startswith("# Tiêu đề viết tay") and text.rstrip().endswith("Phần cuối viết tay")
    assert "cũ" not in text and "Chưa được người duyệt" in text
    run_dir = tmp_path / "eval" / summary["run_id"]
    with open(run_dir / "review_50.csv", encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 3 and all(r["dung_kien_thuc"] == "" and r["can_sua"] == "" for r in rows)
    assert rows[0]["context"].startswith("Giao thức TLS")


def test_retry_then_valid_and_permanent_invalid(tmp_path):
    calls = {"gen": 0}

    def responder(body):
        if is_self_check(body):
            return completion(json.dumps({"answer": "A", "evidence": ""}))
        calls["gen"] += 1
        # Item 1: hỏng rồi đúng; item 2 & 3: hỏng mãi.
        if calls["gen"] == 2:
            return completion(json.dumps(GOOD, ensure_ascii=False))
        return completion("<think>đang nghĩ</think> không phải JSON")

    with FakeServer(responder) as s:
        m = run_eval(_cfg(s, tmp_path, max_retries=2))["metrics"]
    assert m["json_valid_first_rate"] == 0.0
    assert m["json_valid_after_retries_rate"] == pytest.approx(1 / 3, abs=1e-3)
    assert calls["gen"] == 2 + 3 + 3
    assert m["self_check_agreement"] == 0.0 and m["grounded_rate"] == 0.0
    assert m["error_categories"] == {"invalid_json": 2, "self_check_mismatch": 1}


def test_structure_failure_skips_self_check(tmp_path):
    bad = {**GOOD, "options": ["Tất cả đều đúng", "ClientHello", "Finished", "Certificate"]}

    def responder(body):
        assert not is_self_check(body)
        return completion(json.dumps(bad, ensure_ascii=False))

    with FakeServer(responder) as s:
        m = run_eval(_cfg(s, tmp_path))["metrics"]
    assert m["structure_pass_rate"] == 0.0
    assert m["error_categories"] == {"structure:catch_all_option": 3}


def test_falls_back_when_schema_rejected(tmp_path):
    def responder(body):
        if "response_format" in body:
            return 400, '{"error":"response_format not supported"}'
        content = CHECK_OK if is_self_check(body) else GOOD
        return completion("```json\n" + json.dumps(content, ensure_ascii=False) + "\n```")

    with FakeServer(responder) as s:
        m = run_eval(_cfg(s, tmp_path))["metrics"]
    assert m["schema_mode_used"] is False and m["structure_pass_rate"] == 1.0


def test_timeout_reported_as_provider_error(tmp_path):
    with FakeServer(lambda body: completion("{}"), delay_s=1.5) as s:
        cfg = _cfg(s, tmp_path)
        cfg.timeout_s = 0.3
        m = run_eval(cfg)["metrics"]
    assert m["provider_errors"] == {"PROVIDER_TIMEOUT": 3}


def test_remote_endpoint_refused_by_default():
    with pytest.raises(RemoteEndpointRefused):
        ChatClient("https://api.example.com/v1", "m")
    ChatClient("https://api.example.com/v1", "m", allow_remote=True)


@pytest.mark.parametrize(
    "url,ok",
    [
        ("http://localhost:11434/v1", True),
        ("http://127.0.0.1:8080/v1", True),
        ("http://127.5.0.1/v1", True),
        ("http://[::1]:11434/v1", True),
        ("http://host.docker.internal:11434/v1", True),
        ("http://10.0.0.5:11434/v1", False),
        ("http://localhost.evil.com/v1", False),
        ("not a url", False),
    ],
)
def test_is_local_url(url, ok):
    assert is_local_url(url) is ok


def test_unreachable_endpoint():
    client = ChatClient("http://127.0.0.1:9/v1", "m", timeout_s=2)
    with pytest.raises(ProviderError) as exc:
        client.chat([{"role": "user", "content": "x"}])
    assert exc.value.code in {"PROVIDER_UNREACHABLE", "PROVIDER_TIMEOUT"}


def test_signal_helpers():
    assert evidence_found("Giao thức TLS bắt đầu bằng thông điệp ClientHello", CTX)
    assert not evidence_found("Câu bịa không có trong tài liệu nào cả", CTX)
    assert not evidence_found("", CTX)
    assert lexical_support("ClientHello", CTX) == 1.0
    assert strictly_longest(["a", "bbbb", "cc", "d"], 1)
    assert not strictly_longest(["aaaa", "bbbb", "cc", "d"], 1)


def test_multiple_correct_detected_only_with_real_quote(tmp_path):
    def responder(body):
        if is_distractor(body):
            text = body["messages"][1]["content"]
            if '"ServerHello"' in text:  # model khẳng định ServerHello đúng, trích câu có thật
                return completion(json.dumps({"dung": True, "trich": "Máy chủ trả lời bằng ServerHello."}, ensure_ascii=False))
            if '"Finished"' in text:  # khẳng định đúng nhưng câu trích bịa -> không tính
                return completion(json.dumps({"dung": True, "trich": "Finished là thông điệp đầu tiên của TLS"}, ensure_ascii=False))
            return NOT_SUPPORTED
        return completion(json.dumps(CHECK_OK if is_self_check(body) else GOOD, ensure_ascii=False))

    with FakeServer(responder) as s:
        m = run_eval(_cfg(s, tmp_path))["metrics"]
    assert m["single_answer_rate"] == 0.0
    assert m["error_categories"] == {"multiple_correct": 3}
