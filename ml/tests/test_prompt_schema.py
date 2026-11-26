import json
from pathlib import Path

import pytest

from examai_ml.prompt import assistant_target, build_messages, build_self_check_messages, build_user_prompt
from examai_ml.schema import (
    has_copy_corruption,
    has_catch_all,
    parse_generation,
    parse_self_check,
    schema_errors,
    structure_errors,
    to_candidate_payload,
)


# --- Hồi quy: rác `khách quan "\n        "dựa trên` trong mọi mẫu ---
def test_prompt_has_no_string_concatenation_garbage():
    p = build_user_prompt(context="Nội dung.", subject="Mạng máy tính")
    assert '"\n' not in p and '        "' not in p and "khách quan \"" not in p


# --- Hồi quy: luôn chèn `Mức độ nhận thức: unknown` ---
@pytest.mark.parametrize("value", ["unknown", "Unknown", "", None, "  "])
def test_unknown_or_empty_fields_omitted(value):
    p = build_user_prompt(context="Nội dung.", subject=value, topic=value, difficulty=value)
    assert "unknown" not in p.lower()
    assert "Môn học" not in p and "Chủ đề" not in p and "Độ khó" not in p
    assert "Mức độ nhận thức" not in p


def test_prompt_includes_known_fields():
    p = build_user_prompt(context="Nội dung.", subject="CSDL", topic="Chuẩn hoá", difficulty="hard")
    assert "Môn học: CSDL" in p and "Chủ đề: Chuẩn hoá" in p and "Độ khó: khó" in p


def test_prompt_requires_context():
    with pytest.raises(ValueError):
        build_user_prompt(context="  ")


def test_messages_roles():
    msgs = build_messages(context="abc")
    assert [m["role"] for m in msgs] == ["system", "user"]


def test_self_check_never_leaks_answer():
    msgs = build_self_check_messages(context="ctx", question="Q?", options=["w", "x", "y", "z"])
    text = json.dumps(msgs, ensure_ascii=False)
    assert "A. w" in text and "D. z" in text
    assert "đáp án đúng là" not in text.lower()


def test_assistant_target_roundtrip():
    s = assistant_target("Q?", ["a", "b", "c", "d"], 2, "vì")
    obj, errs = parse_generation(s)
    assert errs == [] and to_candidate_payload(obj)["answer"] == 2


@pytest.mark.parametrize(
    "text",
    [
        '<think>\nsuy nghĩ...\n</think>\n{"question":"Q?","options":["a","b","c","d"],"answer":"B","explanation":"e"}',
        '```json\n{"question":"Q?","options":["a","b","c","d"],"answer":"b","explanation":"e"}\n```',
        'Đây là câu hỏi: {"question":"Q?","options":["a","b","c","d"],"answer":"B","explanation":"e"} xong.',
    ],
)
def test_tolerant_parse(text):
    obj, errs = parse_generation(text)
    assert errs == [] and to_candidate_payload(obj)["answer"] == 1


def test_unclosed_think_is_invalid():
    obj, errs = parse_generation('<think>{"question": "nháp"... bị cắt')
    assert obj is None and errs == ["invalid_json"]


@pytest.mark.parametrize(
    "obj,err",
    [
        ({"question": "Q", "options": ["a", "b", "c"], "answer": "A", "explanation": ""}, "options_not_4_strings"),
        ({"question": "Q", "options": ["a", "b", "c", "d"], "answer": 0, "explanation": ""}, "answer_not_letter"),
        ({"question": "Q", "options": ["a", "b", "c", "d"], "answer": "E", "explanation": ""}, "answer_not_letter"),
        ({"question": "Q", "options": ["a", "b", "c", "d"], "answer": "A"}, "missing_explanation"),
        ({"question": "Q", "options": ["a", "b", "c", "d"], "answer": "A", "explanation": "", "x": 1}, "extra_keys"),
        ([], "not_object"),
    ],
)
def test_schema_errors(obj, err):
    assert err in schema_errors(obj)


@pytest.mark.parametrize(
    "option",
    [
        "Tất cả đều đúng",
        "Tất cả các đáp án trên đều đúng",
        "Tất cả các phương án trên",
        "Cả A và B",
        "cả A, B",
        "Cả hai A và C",
        "Không có đáp án nào đúng",
        "Các đáp án trên đều sai",
        "All of the above",
        "None of the above.",
        "Both A and B",
    ],
)
def test_catch_all_detected(option):
    assert has_catch_all(option)


@pytest.mark.parametrize("option", ["Tất cả tiến trình con", "Cả hệ thống bị treo", "Không gian địa chỉ ảo", "Toàn bộ bộ nhớ RAM"])
def test_catch_all_not_overmatching(option):
    assert not has_catch_all(option)


def test_structure_errors():
    base = {"question": "Q", "options": ["a", "b", "c", "d"], "answer": "A", "explanation": "e"}
    assert structure_errors(base) == []
    assert "duplicate_options" in structure_errors({**base, "options": ["a", "A ", "c", "d"]})
    assert "empty_option" in structure_errors({**base, "options": ["a", "", "c", "d"]})
    assert "empty_explanation" in structure_errors({**base, "explanation": " "})


def test_parse_self_check():
    obj, errs = parse_self_check('<think></think>{"answer": "c", "evidence": "câu"}')
    assert errs == [] and obj == {"answer": "C", "evidence": "câu"}
    assert parse_self_check("không biết")[1] == ["invalid_json"]


# --- Lỗi chép hỏng của qwen3:4b (baseline 2026-11-12): đoạn chép từ tài liệu bị chèn ": " ---
@pytest.mark.parametrize(
    "text,context",
    [
        ("Sự kiện lỗi trang xảy ra và hệ điều: hành sẽ nạp trang từ đĩa.", "lỗi trang (page fault) sẽ xảy ra và hệ điều hành sẽ tiến hành nạp trang"),
        ("Phần đuôi chứa mã sửa sai (E: ECC)", "phần đuôi chứa mã sửa sai (ECC). Mã ECC cho phép"),
        ("quá trình ánh xạ địa chỉ trong vi xử lý Intel Pent: Đầu tiên, địa chỉ lôgic", "Quá trình ánh xạ địa chỉ trong vi xử lý Intel Pentium diễn ra qua hai giai đoạn. Đầu tiên, địa chỉ"),
        ("Truy: truy vấn phân tách", "Trong CSDL quan hệ, các truy vấn đối xứng trả về kết quả dưới dạng quan hệ."),
        ("Trong hệ thống file FAT12 và FAT1.6, thư mục gốc", "Trong hệ thống file FAT12 và FAT16, thư mục gốc được đặt"),
        ("P aaS cung cấp các phần mềm đã cài đặt sẵn", "Mô hình PaaS cung cấp một tập hợp các phần mềm"),
    ],
)
def test_copy_corruption_detected(text, context):
    assert has_copy_corruption(text, context)


@pytest.mark.parametrize(
    "text,context",
    [
        ("Theo tài liệu: 'Tiến trình là một thực thể động'", "Tiến trình là một thực thể động, đại diện cho một chương trình"),
        ("Bước 4: Cải thiện lược đồ cơ sở dữ liệu.", "Bước 4 trong thiết kế là cải thiện lược đồ cơ sở dữ liệu"),
        ("Cho các quan hệ: S (sinh viên), P (giáo sư)", "các quan hệ S (sinh viên), P (giáo sư)"),
        ("Khoá: chính", ""),
    ],
)
def test_copy_corruption_not_overmatching(text, context):
    assert not has_copy_corruption(text, context)


@pytest.mark.skipif(not (Path(__file__).resolve().parents[2] / 'data' / 'mcq_unified.jsonl').exists(), reason='thiếu ngân hàng câu hỏi (D131)')
def test_copy_corruption_never_flags_human_written_dataset():
    from conftest import SOURCE_JSONL
    from examai_ml.data import load_and_filter

    kept, _ = load_and_filter(SOURCE_JSONL)
    flagged = [r.external_id for r in kept if r.context and any(has_copy_corruption(t, r.context) for t in [r.question, *r.options])]
    assert flagged == []


def test_structure_errors_reports_copy_corruption_only_with_context():
    obj = {"question": "Q?", "options": ["hệ điều: hành", "b", "c", "d"], "answer": "A", "explanation": "e"}
    assert "copy_corruption" in structure_errors(obj, "hệ điều hành quản lý tài nguyên")
    assert "copy_corruption" not in structure_errors(obj)


# --- Kiểm phương án sai, độ dài, gần trùng (2026-11-13) ---
from examai_ml.prompt import build_distractor_check_messages  # noqa: E402
from examai_ml.schema import correct_much_longer, is_near_duplicate, parse_distractor_check  # noqa: E402

CTX_TLS = "Phiên TLS bắt đầu khi máy khách gửi ClientHello. Máy chủ trả lời bằng ServerHello."


def test_distractor_messages_contain_one_option_and_no_answer():
    msgs = build_distractor_check_messages(context=CTX_TLS, question="Máy khách gửi gì đầu tiên?", option="ServerHello")
    user = msgs[1]["content"]
    assert '"ServerHello"' in user and "Máy khách gửi gì đầu tiên?" in user and user.startswith("TÀI LIỆU:")
    assert "{question}" not in user and "{option}" not in user


def test_parse_distractor_check_requires_real_quote():
    assert parse_distractor_check('{"dung": true, "trich": "Máy chủ trả lời bằng ServerHello."}', CTX_TLS) is True
    assert parse_distractor_check('{"dung": true, "trich": "Câu bịa không có trong tài liệu"}', CTX_TLS) is False
    assert parse_distractor_check('{"dung": false, "trich": ""}', CTX_TLS) is False
    assert parse_distractor_check("không phải json", CTX_TLS) is None


def test_correct_much_longer():
    assert correct_much_longer(["ngắn", "ngắn hai", "đáp án đúng dài hơn hẳn mọi phương án", "ba"], 2)
    assert not correct_much_longer(["ClientHello", "ServerHello", "Finished", "Certificate"], 0)
    assert not correct_much_longer(["dài dài dài dài dài", "a", "b", "c"], 1)


def test_near_duplicate_in_job():
    q1 = "Trong quá trình bắt tay TLS, thông điệp nào được sử dụng để kết thúc quá trình và kiểm tra tính toàn vẹn của các thông điệp trước đó?"
    q2 = "Trong quá trình bắt tay (handshake) trong SSL/TLS, thông điệp nào được dùng để xác nhận tính toàn vẹn của các thông điệp bắt tay trước đó?"
    q4 = "Trong quá trình thiết lập kết nối TLS, thông điệp nào được sử dụng để xác thực máy chủ và trao đổi khoá phiên?"
    assert is_near_duplicate(q2, "Finished", [(q1, "Finished")])
    assert not is_near_duplicate(q2, "ServerHello", [(q1, "Finished")])  # khác đáp án, giống < 0.8
    assert not is_near_duplicate(q4, "Finished", [(q1, "Finished")])
    assert is_near_duplicate(q1 + " ", "X", [(q1, "Y")])  # gần như y hệt
    assert not is_near_duplicate(q1, "Finished", [])
