"""Logic huấn luyện không cần GPU, dùng bởi notebook QLoRA (ml/notebooks).

Notebook chỉ gọi các hàm ở đây; không chép code vào cell.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable, Sequence

TemplateFn = Callable[..., str]


def to_prompt_completion(example: dict, apply_chat_template: TemplateFn, eos: str) -> dict:
    """Tách mẫu `messages` thành prompt (system+user, có generation prompt) và completion.

    Loss chỉ tính trên completion (phần trả lời của assistant). `apply_chat_template`
    là tokenizer.apply_chat_template; với Qwen3 truyền enable_thinking=False để
    prompt kết thúc bằng khối <think></think> rỗng, khớp với lúc suy luận.
    """
    messages = example["messages"]
    if not messages or messages[-1]["role"] != "assistant":
        raise ValueError("last_message_must_be_assistant")
    prompt = apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    return {"prompt": prompt, "completion": messages[-1]["content"] + eos}


IGNORE_INDEX = -100


def build_features(prompt_ids: Sequence[int], completion_ids: Sequence[int]) -> dict:
    """input_ids = prompt + completion; labels che phần prompt bằng -100.

    Chỉ phần trả lời của assistant được tính loss (notebook cũ tính loss trên cả prompt,
    khiến model học chép lại hướng dẫn). KHÔNG cắt ở đây: độ dài được kiểm bởi
    choose_max_length/assert_no_truncation trên toàn bộ tập.
    """
    if not completion_ids:
        raise ValueError("empty_completion")
    input_ids = list(prompt_ids) + list(completion_ids)
    labels = [IGNORE_INDEX] * len(prompt_ids) + list(completion_ids)
    return {"input_ids": input_ids, "attention_mask": [1] * len(input_ids), "labels": labels}


@dataclass
class LengthPlan:
    max_length: int
    kept_indices: list[int]
    dropped_indices: list[int]
    longest_kept: int
    percentile_99: int


def choose_max_length(full_lengths: Sequence[int], cap: int, multiple_of: int = 64) -> LengthPlan:
    """Chọn max_length từ độ dài token THỰC của toàn bộ tập train.

    max_length = độ dài mẫu dài nhất còn giữ, làm tròn lên bội số `multiple_of`, không
    vượt `cap`. Mẫu dài hơn cap bị loại (không cắt), nên không mẫu nào mất phần trả lời
    vốn nằm ở cuối chuỗi.
    """
    if cap <= 0:
        raise ValueError("cap phải > 0")
    if not full_lengths:
        raise ValueError("empty_lengths")
    kept = [i for i, n in enumerate(full_lengths) if n <= cap]
    dropped = [i for i, n in enumerate(full_lengths) if n > cap]
    if not kept:
        raise ValueError("all_examples_exceed_cap")
    longest = max(full_lengths[i] for i in kept)
    max_length = min(cap, int(math.ceil(longest / multiple_of) * multiple_of))
    ordered = sorted(full_lengths)
    p99 = ordered[min(len(ordered) - 1, int(math.ceil(0.99 * len(ordered))) - 1)]
    return LengthPlan(max_length, kept, dropped, longest, p99)


def assert_no_truncation(full_lengths: Sequence[int], max_length: int) -> None:
    over = [n for n in full_lengths if n > max_length]
    if over:
        raise AssertionError(f"{len(over)} mẫu dài hơn max_length={max_length}; phần trả lời sẽ bị cắt")


def adapter_wins(base: dict, tuned: dict, length_bias_tolerance: float = 0.0) -> tuple[bool, str]:
    """Quy tắc quyết định: dùng adapter chỉ khi nó THẮNG model gốc ở tự kiểm đáp án
    và bám tài liệu, và KHÔNG tệ hơn ở thiên lệch độ dài (càng gần 25% càng tốt)."""
    reasons = []
    if not tuned["self_check_agreement"] > base["self_check_agreement"]:
        reasons.append("tự kiểm đáp án không tốt hơn")
    if not tuned["grounded_rate"] > base["grounded_rate"]:
        reasons.append("bám tài liệu không tốt hơn")
    base_bias = abs(base["longest_correct_rate"] - 0.25)
    tuned_bias = abs(tuned["longest_correct_rate"] - 0.25)
    if tuned_bias > base_bias + length_bias_tolerance:
        reasons.append("thiên lệch độ dài tệ hơn")
    if reasons:
        return False, "Giữ model gốc: " + "; ".join(reasons)
    return True, "Dùng adapter: thắng cả tự kiểm và bám tài liệu, không tệ hơn về độ dài"
