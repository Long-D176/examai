"""Golden file dùng chung với worker TypeScript (apps/worker/src/spec.spec.ts).

Python là nguồn sự thật: test này dựng lại kết quả và so với file golden. Đặt
EXAMAI_UPDATE_GOLDEN=1 để ghi lại file khi cố ý đổi prompt_spec.json.
"""

import json
import os

import pytest
from pathlib import Path

from examai_ml.prompt import build_distractor_check_messages, build_messages, build_self_check_messages
from examai_ml.schema import (
    correct_much_longer,
    has_catch_all,
    has_copy_corruption,
    has_truncated_option,
    is_near_duplicate,
    parse_distractor_check,
    parse_generation,
    strip_option_labels,
    structure_errors,
)
from examai_ml.text import normalize_text

GOLDEN = Path(__file__).with_name("golden") / "prompt_cases.json"

PROMPT_INPUTS = [
    {"context": "Một đoạn tài liệu.", "subject": None, "topic": None, "difficulty": None},
    {"context": "  Dòng 1  \n\n\n\nDòng\t2 ", "subject": "unknown", "topic": "", "difficulty": "unknown"},
    {"context": "Tie\u0302\u0301ng Vie\u0323\u0302t\u200b có NFD.", "subject": "Mạng máy tính", "topic": "TLS", "difficulty": "hard"},
    {"context": "abc", "subject": "CSDL", "topic": None, "difficulty": "easy"},
    {"context": "abc", "subject": "CSDL", "topic": None, "difficulty": "MEDIUM"},
]
NORMALIZE_INPUTS = ["a  \t b\n\nc\u00a0d", "C:\\system", "x\x00y\x07z\ufeff", "Tie\u0302\u0301ng"]
OPTIONS = [
    "Tất cả đều đúng", "Tất cả các đáp án trên đều đúng", "Cả A và B", "cả A, B", "Không có đáp án nào đúng",
    "Các đáp án trên đều sai", "All of the above", "None of the above.", "Both A and B",
    "Tất cả tiến trình con", "Cả hệ thống bị treo", "Không gian địa chỉ ảo", "Toàn bộ bộ nhớ RAM", "ClientHello",
]
PARSE_INPUTS = [
    '<think>x</think>{"question":"Q?","options":["a","b","c","d"],"answer":"b","explanation":"e"}',
    '```json\n{"question":"Q?","options":["a","b","c","d"],"answer":"B","explanation":"e"}\n```',
    'trước {"question":"Q?","options":["a","b","c"],"answer":"B","explanation":"e"} sau',
    '{"question":"Q?","options":["a","A","c","d"],"answer":"E","explanation":""}',
    '{"question":"Q { } ?","options":["a","b","c","Tất cả đều đúng"],"answer":"A","explanation":" "}',
    "<think>chưa đóng {\"question\":",
    "không có json",
    '{"question":"Q?","options":["A. a","B. A","C. c","D. d"],"answer":"A","explanation":"e"}',
]
COPY_CASES = [
    ["Sự kiện lỗi trang xảy ra và hệ điều: hành sẽ nạp trang.", "lỗi trang sẽ xảy ra và hệ điều hành sẽ tiến hành nạp trang"],
    ["Phần đuôi chứa mã sửa sai (E: ECC)", "phần đuôi chứa mã sửa sai (ECC)."],
    ["Intel Pent: Đầu tiên", "vi xử lý Intel Pentium diễn ra qua hai giai đoạn. Đầu tiên"],
    ["Truy: truy vấn phân tách", "các truy vấn đối xứng trả về kết quả"],
    ["Theo tài liệu: 'Tiến trình là một thực thể động'", "Tiến trình là một thực thể động"],
    ["Bước 4: Cải thiện lược đồ", "Bước 4 là cải thiện lược đồ"],
    ["các quan hệ: S (sinh viên)", "các quan hệ S (sinh viên)"],
    ["Mức trừu tượng: vật lý", "mức vật lý"],
    ["Tiến trình: một thực thể", "Tiến trình: một thực thể"],
    ["Phần đuôi chứa mã sửa sai (E:CC)", "phần đuôi chứa mã sửa sai (ECC)."],
    ["Tỉ lệ 3:4 và tỉ lệ a:b", "tỉ lệ 34 và ab"],
    ["Giờ bắt đầu 8:30", "8:30 là giờ bắt đầu"],
    ["Hệ thống file FAT12 và FAT1.6", "Trong hệ thống file FAT12 và FAT16, thư mục gốc"],
    ["P aaS cung cấp phần mềm", "Mô hình PaaS cung cấp"],
    ["Hệ điều hành quản lý", "hệ điều hành quản lý tài nguyên"],
    ["Mô hình Paa S", "Mô hình Paa S và PaaS"],
]
Q1 = "Trong quá trình bắt tay TLS, thông điệp nào được sử dụng để kết thúc quá trình và kiểm tra tính toàn vẹn của các thông điệp trước đó?"
Q2 = "Trong quá trình bắt tay (handshake) trong SSL/TLS, thông điệp nào được dùng để xác nhận tính toàn vẹn của các thông điệp bắt tay trước đó?"
NEAR_DUP_CASES = [
    [Q2, "Finished", [[Q1, "Finished"]]],
    [Q2, "ServerHello", [[Q1, "Finished"]]],
    [Q1 + " ", "X", [[Q1, "Y"]]],
    ["Hệ điều hành là gì?", "a", [[Q1, "a"]]],
]
LENGTH_CASES = [
    [["ngắn", "ngắn hai", "đáp án đúng dài hơn hẳn mọi phương án", "ba"], 2],
    [["ClientHello", "ServerHello", "Finished", "Certificate"], 0],
    [["dài dài dài dài dài", "a", "b", "c"], 1],
    [["abcdefghij", "abcdef", "ab", "a"], 0],
]
CTX_TLS = "Phiên TLS bắt đầu khi máy khách gửi ClientHello. Máy chủ trả lời bằng ServerHello."
DISTRACTOR_CASES = [
    '{"dung": true, "trich": "Máy chủ trả lời bằng ServerHello."}',
    '{"dung": true, "trich": "Câu bịa không có trong tài liệu"}',
    '{"dung": false, "trich": ""}',
    "không phải json",
    '<think>x</think>{"dung": true, "trich": "máy chủ trả lời bằng serverhello"}',
]
LABELLED_OPTIONS = [
    ["A. ClientHello", "B. ServerHello", "C. Finished", "D. Certificate"],
    ["(A) x", "(B) y", "(C) z", "(D) w"],
    ["a) x", "b) y", "c) z", "d) w"],
    ["A. ClientHello", "ServerHello", "C. Finished", "D. Certificate"],
    ["B. x", "A. y", "C. z", "D. w"],
    ["A.x", "B:y", "C) z", "D. w"],
    ["Apple", "Banana", "Cherry", "Date"],
]


def build() -> dict:
    parse_cases = []
    for text in PARSE_INPUTS:
        obj, errs = parse_generation(text)
        parse_cases.append({"input": text, "schema_errors": errs, "structure_errors": structure_errors(obj) if obj else None})
    return {
        "prompts": [{"input": i, "messages": build_messages(**i)} for i in PROMPT_INPUTS],
        "self_check": {
            "input": {"context": "Ngữ cảnh.", "question": "Câu?", "options": ["w", "x", "y", "z"]},
            "messages": build_self_check_messages(context="Ngữ cảnh.", question="Câu?", options=["w", "x", "y", "z"]),
        },
        "normalize": [{"input": s, "output": normalize_text(s)} for s in NORMALIZE_INPUTS],
        "catch_all": [{"input": o, "output": has_catch_all(o)} for o in OPTIONS],
        "parse": parse_cases,
        "copy_corruption": [{"text": t, "context": c, "output": has_copy_corruption(t, c)} for t, c in COPY_CASES],
        "truncated_options": [{**case, "output": has_truncated_option(case["question"], case["options"])} for case in TRUNCATED_CASES],
        "distractor_check": {
            "input": {"context": CTX_TLS, "question": "Máy khách gửi gì đầu tiên?", "option": "ServerHello"},
            "messages": build_distractor_check_messages(context=CTX_TLS, question="Máy khách gửi gì đầu tiên?", option="ServerHello"),
            "parse": [{"text": t, "output": parse_distractor_check(t, CTX_TLS)} for t in DISTRACTOR_CASES],
        },
        "near_duplicate": [{"question": q, "answer": a, "existing": e, "output": is_near_duplicate(q, a, [tuple(x) for x in e])} for q, a, e in NEAR_DUP_CASES],
        "correct_much_longer": [{"options": o, "answer": a, "output": correct_much_longer(o, a)} for o, a in LENGTH_CASES],
        "option_labels": [{"input": o, "output": strip_option_labels(o)} for o in LABELLED_OPTIONS],
    }


def test_golden_matches():
    data = build()
    if os.environ.get("EXAMAI_UPDATE_GOLDEN") == "1" or not GOLDEN.exists():
        GOLDEN.parent.mkdir(exist_ok=True)
        GOLDEN.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    assert json.loads(GOLDEN.read_text(encoding="utf-8")) == data


# Real PDF regression; expected clean fields are fixed, not derived from the validator.
TRIAL = json.loads((GOLDEN.parents[3] / "data/derived/eval/20261113-user-trial/candidates.json").read_text(encoding="utf-8"))
TRUNCATED_CASES = json.loads(GOLDEN.read_text(encoding="utf-8"))["truncated_options"]
for row in TRIAL[3:]:
    p = row["payload"]
    COPY_CASES.extend([[t, p["context"]] for t in [p["question"], *p["options"], p["explanation"]]])

def test_real_pdf_copy_fields_clean():
    for row in TRIAL[3:]:
        p = row["payload"]
        for t in [p["question"], *p["options"], p["explanation"]]:
            assert not has_copy_corruption(t, p["context"])

def test_truncated_options_expected():
    for case in TRUNCATED_CASES:
        assert has_truncated_option(case["question"], case["options"]) == case["output"]

@pytest.mark.skipif(not (Path(__file__).resolve().parents[2] / 'data' / 'mcq_unified.jsonl').exists(), reason='thiếu ngân hàng câu hỏi (D131)')
def test_truncated_options_never_flags_human_written_dataset():
    from conftest import SOURCE_JSONL
    from examai_ml.data import load_and_filter
    kept, _ = load_and_filter(SOURCE_JSONL)
    assert [r.external_id for r in kept if r.context and has_truncated_option(r.question, r.options)] == []
