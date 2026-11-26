"""Kiểm tra tĩnh notebook QLoRA và các hàm nó gọi (không cần GPU)."""

import ast
import importlib
import json
import re
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

import pytest
from conftest import rec

from examai_ml.bundle import DATA_FILES, make_bundle
from examai_ml.evaluate import EvalConfig, run_eval
from examai_ml.local_server import start_chat_server
from examai_ml.training import IGNORE_INDEX, build_features

NB_DIR = Path(__file__).resolve().parents[1] / "notebooks"
NB = NB_DIR / "examai_qlora.ipynb"


def _notebook():
    return json.loads(NB.read_text(encoding="utf-8"))


def _code_cells():
    return ["".join(c["source"]) for c in _notebook()["cells"] if c["cell_type"] == "code"]


def _python_only(src: str) -> str:
    # Bỏ magic của IPython (%pip, !cmd) để ast parse được.
    return "\n".join("pass" if line.lstrip().startswith(("%", "!")) else line for line in src.splitlines())


def test_notebook_is_up_to_date_with_builder():
    sys.path.insert(0, str(NB_DIR))
    try:
        import build_notebook  # noqa: PLC0415

        assert _notebook() == json.loads(json.dumps(build_notebook.build(), ensure_ascii=False))
    finally:
        sys.path.remove(str(NB_DIR))


def test_notebook_structure_valid():
    nb = _notebook()
    assert nb["nbformat"] == 4 and nb["nbformat_minor"] >= 5
    ids = [c["id"] for c in nb["cells"]]
    assert len(ids) == len(set(ids))
    for c in nb["cells"]:
        assert c["cell_type"] in {"markdown", "code"} and isinstance(c["source"], list)
        if c["cell_type"] == "code":
            assert c["outputs"] == [] and c["execution_count"] is None


def test_every_code_cell_parses():
    for src in _code_cells():
        ast.parse(_python_only(src))


def test_every_examai_ml_import_exists():
    names = []
    for src in _code_cells():
        for node in ast.walk(ast.parse(_python_only(src))):
            if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("examai_ml"):
                names += [(node.module, alias.name) for alias in node.names]
    assert names, "notebook phải dùng gói examai_ml"
    for module, name in names:
        assert hasattr(importlib.import_module(module), name), f"{module}.{name}"


def test_first_cell_states_decision_rule_and_gpu_status():
    first = "".join(_notebook()["cells"][0]["source"])
    assert "chưa chạy trên GPU" in first and "cell 1–8 đã chạy thật" in first
    assert "Quy tắc quyết định" in first and "tự kiểm đáp án" in first and "bám tài liệu" in first and "độ dài" in first
    assert "tiếp tục dùng model gốc" in first


def test_training_requirements_present():
    cells = _code_cells()
    joined = "\n".join(cells)
    # Nạp model để huấn luyện đúng một lần (cell gộp nạp lại bản FP16 trên CPU sau khi giải phóng).
    loads = [i for i, c in enumerate(cells) if "AutoModelForCausalLM.from_pretrained(" in c]
    merge_cell = next(i for i, c in enumerate(cells) if "merge_and_unload" in c)
    assert len([i for i in loads if i != merge_cell]) == 1
    assert "del trainer, model" in cells[merge_cell]
    assert "prepare_model_for_kbit_training(" in joined
    assert 'raise RuntimeError("Model đã được nạp' in joined
    assert "bnb_4bit_compute_dtype=COMPUTE_DTYPE" in joined and "torch_dtype=COMPUTE_DTYPE" in joined
    assert "fp16=not USE_BF16" in joined and "bf16=USE_BF16" in joined
    assert "build_features(" in joined and "label_pad_token_id=-100" in joined
    assert "choose_max_length(" in joined and "assert_no_truncation(" in joined
    assert re.search(r'eval_strategy="steps"', joined) and "load_best_model_at_end=True" in joined
    assert 'metric_for_best_model="eval_loss"' in joined and "save_pretrained(ADAPTER_DIR)" in joined
    assert "run_eval(" in joined and "adapter_wins(" in joined and "disable_adapter()" in joined
    assert "convert_hf_to_gguf.py" in joined
    assert "enable_thinking=False" in joined
    assert "max_length=768" not in joined
    # transformers 5 (Colab 11/2026) không còn warmup_ratio — lỗi thật khi chạy lần đầu trên T4.
    assert "warmup_ratio" not in joined and "warmup_steps=WARMUP_STEPS" in joined


def test_build_features_masks_prompt():
    f = build_features([1, 2, 3], [4, 5])
    assert f["input_ids"] == [1, 2, 3, 4, 5]
    assert f["labels"] == [IGNORE_INDEX] * 3 + [4, 5]
    assert f["attention_mask"] == [1] * 5
    with pytest.raises(ValueError):
        build_features([1], [])


def test_local_server_runs_the_same_eval(tmp_path):
    good = {"question": "Máy khách gửi gì đầu tiên?", "options": ["ServerHello", "ClientHello", "Finished", "Certificate"], "answer": "B", "explanation": "Theo tài liệu."}

    def chat_fn(messages, max_tokens, temperature):
        if messages[0]["content"].startswith("Bạn là người giải đề"):
            return json.dumps({"answer": "B", "evidence": "TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi."})
        return "<think></think>" + json.dumps(good, ensure_ascii=False)

    base_url, stop = start_chat_server(chat_fn)
    try:
        test = tmp_path / "test.records.jsonl"
        test.write_text(json.dumps(rec(1, context="TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi.").to_dict(), ensure_ascii=False) + "\n", encoding="utf-8")
        summary = run_eval(EvalConfig(base_url=base_url, model="hf", test_path=test, train_path=test, out_dir=tmp_path / "e", label="base"))
        assert summary["metrics"]["self_check_agreement"] == 1.0
        req = urllib.request.Request(base_url.replace("/v1", "/other"), data=b"{}", method="POST")
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(req, timeout=5)
    finally:
        stop()


def test_local_server_returns_500_on_generation_error(tmp_path):
    def boom(*_):
        raise RuntimeError("cuda oom")

    base_url, stop = start_chat_server(boom)
    try:
        req = urllib.request.Request(base_url + "/chat/completions", data=json.dumps({"messages": []}).encode(), headers={"content-type": "application/json"}, method="POST")
        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(req, timeout=5)
        assert exc.value.code == 500
    finally:
        stop()


def test_bundle_contains_package_and_data(tmp_path):
    data = tmp_path / "data"
    data.mkdir()
    for name in DATA_FILES:
        (data / name).write_text("{}\n", encoding="utf-8")
    out = make_bundle(data, tmp_path / "b.zip")
    names = set(zipfile.ZipFile(out).namelist())
    assert {"examai_ml/__init__.py", "examai_ml/prompt_spec.json", "examai_ml/training.py", "data/train.jsonl", "data/manifest.json"} <= names
    assert not any("__pycache__" in n for n in names)
    (data / "test.jsonl").unlink()
    with pytest.raises(FileNotFoundError):
        make_bundle(data, tmp_path / "c.zip")


def test_bundle_is_importable_standalone(tmp_path):
    data = tmp_path / "data"
    data.mkdir()
    for name in DATA_FILES:
        (data / name).write_text("{}\n", encoding="utf-8")
    zipfile.ZipFile(make_bundle(data, tmp_path / "b.zip")).extractall(tmp_path / "x")
    code = "from examai_ml.training import to_prompt_completion; from examai_ml.evaluate import run_eval; from examai_ml.local_server import start_chat_server; print('ok')"
    result = subprocess.run([sys.executable, "-I", "-c", f"import sys; sys.path.insert(0, r'{tmp_path / 'x'}'); {code}"], capture_output=True, text=True, timeout=60)
    assert result.stdout.strip() == "ok", result.stderr
