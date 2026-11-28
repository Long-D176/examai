import pytest
from examai_ml.prompt import build_user_prompt
from examai_ml.schema import load_spec


@pytest.mark.parametrize("difficulty", ["EASY", "MEDIUM", "HARD"])
def test_difficulty_guidance(difficulty):
    guidance = load_spec()["difficulty_instructions"][difficulty.lower()]
    assert guidance in build_user_prompt(context="Nguồn", difficulty=difficulty)
    assert "Không hỏi lại nguyên văn một định nghĩa" in guidance


def test_unknown_difficulty():
    prompt = build_user_prompt(context="Nguồn", difficulty="unknown")
    assert all(f"Mức {level}" not in prompt for level in ["EASY", "MEDIUM", "HARD"])
