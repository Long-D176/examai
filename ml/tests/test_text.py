import pytest

from examai_ml.text import chunk_text, normalize_text


# --- Hồi quy: clean_text dùng r"\\s+" (khớp chữ `\s`, không khớp khoảng trắng) ---
def test_collapses_real_whitespace():
    assert normalize_text("a  \t b\n\nc\u00a0\u00a0d") == "a b c d"


def test_does_not_eat_literal_backslash_s():
    # Regex cũ r"\\s+" sẽ biến "C:\\system" thành "C: ystem".
    assert normalize_text("C:\\system\\sql") == "C:\\system\\sql"


def test_nfc_and_control_chars():
    decomposed = "Tie\u0302\u0301ng Vie\u0323\u0302t"  # dạng NFD
    assert normalize_text(decomposed) == "Tiếng Việt"
    assert normalize_text("a\x00b\x07c\u200bd\ufeff") == "abcd"


def test_keep_newlines_mode():
    assert normalize_text("a  b\n\n\n\nc \t d\r\ne", keep_newlines=True) == "a b\n\nc d\ne"


def test_none_is_empty():
    assert normalize_text(None) == ""


# --- Hồi quy: chunk lặp vô hạn khi end chạm cuối văn bản ---
def test_chunk_empty_text():
    assert chunk_text("", 100, 20) == []


def test_chunk_shorter_than_size():
    chunks = chunk_text("abc", 100, 20)
    assert [(c.start, c.end, c.text) for c in chunks] == [(0, 3, "abc")]


def test_chunk_exact_multiple_terminates():
    text = "x" * 300
    chunks = chunk_text(text, 100, 0)
    assert [(c.start, c.end) for c in chunks] == [(0, 100), (100, 200), (200, 300)]


def test_chunk_exact_multiple_with_overlap_terminates():
    text = "y" * 200
    chunks = chunk_text(text, 100, 20)
    assert chunks[-1].end == 200
    assert [(c.start, c.end) for c in chunks] == [(0, 100), (80, 180), (160, 200)]


def test_chunk_whitespace_only_pages_skipped():
    assert chunk_text("     ", 3, 1) == []


@pytest.mark.parametrize("size,overlap", [(0, 0), (10, 10), (10, -1)])
def test_chunk_rejects_bad_params(size, overlap):
    with pytest.raises(ValueError):
        chunk_text("abc", size, overlap)


def test_chunk_covers_whole_text():
    text = "".join(chr(65 + i % 26) for i in range(1037))
    chunks = chunk_text(text, 128, 32)
    assert chunks[0].start == 0 and chunks[-1].end == len(text)
    for a, b in zip(chunks, chunks[1:]):
        assert b.start == a.end - 32
