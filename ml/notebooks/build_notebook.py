"""Sinh ml/notebooks/examai_qlora.ipynb từ các cell dưới đây (nguồn sự thật của notebook).

Chạy: python ml/notebooks/build_notebook.py
Mọi logic không cần GPU nằm trong gói examai_ml và có test; cell chỉ ghép các bước.
"""

import json
from pathlib import Path

CELLS: list[tuple[str, str]] = []


def md(text: str) -> None:
    CELLS.append(("markdown", text.strip("\n")))


def code(text: str) -> None:
    CELLS.append(("code", text.strip("\n")))


md(r"""
# ExamAI — QLoRA cho sinh câu hỏi trắc nghiệm từ tài liệu (Colab T4)

> **Trạng thái:** cell 1–8 đã chạy thật trên Colab T4 ngày 2026-11-13 (transformers 5.22.1, peft 0.21.2,
> Python 3.13): huấn luyện 108 bước trong 56 phút, eval loss tốt nhất 0,5068; bảng so sánh cho kết quả
> **giữ model gốc** (adapter làm thiên lệch độ dài tệ hơn). Cell 9–10 (gộp, GGUF) **chưa chạy trên GPU** vì
> quy tắc quyết định không chọn adapter. Chi tiết: `docs/AI_EVAL_REPORT.md`.

## Quy tắc quyết định (đọc trước khi dùng kết quả)

Chỉ dùng adapter nếu, trên **cùng** tập test và **cùng** bộ đo (`examai_ml.evaluate.run_eval`):

1. tỷ lệ **tự kiểm đáp án** của model có adapter **cao hơn** model gốc, **và**
2. tỷ lệ **bám tài liệu** **cao hơn** model gốc, **và**
3. **thiên lệch độ dài** (tỷ lệ đáp án đúng là phương án dài nhất, càng gần 25% càng tốt) **không tệ hơn**.

Nếu không đạt cả ba: **tiếp tục dùng model gốc**. Hai chỉ số đầu do chính model chấm nên chỉ là
tín hiệu; kết luận về đúng kiến thức cần người có chuyên môn chấm file CSV 50 câu.

## Chuẩn bị (trên máy Windows, một lần)

```powershell
cd ml
.venv\Scripts\python -m examai_ml prepare     # tạo data/derived/ml/*
.venv\Scripts\python -m examai_ml bundle      # tạo data/derived/examai_colab_bundle.zip
```

Tải `examai_colab_bundle.zip` lên Google Drive, thư mục `MyDrive/examai/`, **hoặc** kéo thả thẳng vào
`/content` (thanh Files bên trái) — khi đó không cần mount Drive nhưng kết quả mất khi phiên kết thúc. File zip chứa gói `examai_ml` (đúng một bản logic, không chép code vào
notebook) và tập train/val/test đã chia theo nhóm context.

**Runtime:** Runtime → Change runtime type → **T4 GPU**. Chạy các cell **một mạch từ trên xuống**;
nếu cần chạy lại, dùng Runtime → Restart session rồi chạy lại từ đầu (cell nạp model từ chối nạp
lần hai trong cùng phiên).

**Giấy phép:** tập huấn luyện hiện tại chỉ gồm nguồn CC BY 4.0 (`p-storm/ViCS-MCQ`). Nếu manifest
in ra ghi chú phi thương mại (CC BY-NC), adapter và model gộp chỉ được dùng phi thương mại.
""")

code(r"""
# 1. Cấu hình — chỉ sửa ở đây
MODEL_ID = "Qwen/Qwen3-4B"        # khớp model đang chạy cục bộ (Ollama qwen3:4b). 8B cần runtime RAM cao để gộp.
DRIVE_DIR = "/content/drive/MyDrive/examai"   # dùng khi bundle nằm trên Drive
LOCAL_BUNDLE = "/content/examai_colab_bundle.zip"  # hoặc tải bundle thẳng vào /content (không cần mount Drive)
TOKEN_CAP = 2048                  # trần độ dài; mẫu dài hơn bị LOẠI (không cắt) và được báo số lượng
SEED = 20261112
EPOCHS = 2
LEARNING_RATE = 2e-4
GRAD_ACCUM = 16
EVAL_STEPS = 20
EVAL_LIMIT = 0                    # 0 = mọi context trong tập test (~86); giảm nếu thiếu thời gian
GGUF_OUTTYPE = "q8_0"             # "q8_0" (~4,3 GB, dùng thẳng) hoặc "f16" (để Ollama tự lượng tử q4_K_M)
""")

code(r"""
# 2. Thư viện (Qwen3 cần transformers >= 4.51)
%pip install -q "transformers>=4.51" "peft>=0.15" "bitsandbytes>=0.45" "accelerate>=1.6" "datasets>=3.0" psutil
""")

code(r"""
# 3. Nạp gói examai_ml và dữ liệu từ bundle
import json, os, sys, zipfile
from pathlib import Path

if Path(LOCAL_BUNDLE).exists():
    # Bundle tải thẳng vào phiên: kết quả lưu trong /content và MẤT khi phiên kết thúc — tải về nếu cần giữ.
    BUNDLE, OUTPUT_DIR = LOCAL_BUNDLE, "/content/examai_output"
else:
    from google.colab import drive
    drive.mount("/content/drive")
    BUNDLE, OUTPUT_DIR = f"{DRIVE_DIR}/examai_colab_bundle.zip", f"{DRIVE_DIR}/qlora-{MODEL_ID.split('/')[-1].lower()}"
print("bundle:", BUNDLE, "| output:", OUTPUT_DIR)
WORK = Path("/content/examai")
WORK.mkdir(exist_ok=True)
with zipfile.ZipFile(BUNDLE) as zf:
    zf.extractall(WORK)
sys.path.insert(0, str(WORK))
DATA = WORK / "data"

from examai_ml.training import adapter_wins, assert_no_truncation, build_features, choose_max_length, to_prompt_completion
from examai_ml.evaluate import EvalConfig, run_eval
from examai_ml.local_server import start_chat_server

manifest = json.loads((DATA / "manifest.json").read_text(encoding="utf-8"))
print({k: manifest[k] for k in ("records_kept", "no_context_excluded_from_generation_training")})
print({k: v["count"] for k, v in manifest["splits"].items()})
print("Phi thương mại:", manifest["noncommercial_notice"] or "không có nguồn NC trong tập huấn luyện")
Path(OUTPUT_DIR).mkdir(parents=True, exist_ok=True)
""")

code(r"""
# 4. Kiểm GPU và chọn dtype. T4 (compute 7.5) không có BF16 gốc → dùng FP16 nhất quán.
import torch
assert torch.cuda.is_available(), "Chưa bật GPU: Runtime → Change runtime type → T4 GPU"
print(torch.cuda.get_device_name(0), f"{torch.cuda.get_device_properties(0).total_memory / 2**30:.1f} GB")
print(f"VRAM đã dùng trước khi nạp model: {torch.cuda.memory_allocated() / 2**30:.2f} GB")
COMPUTE_DTYPE = torch.bfloat16 if torch.cuda.is_bf16_supported() and torch.cuda.get_device_capability()[0] >= 8 else torch.float16
USE_BF16 = COMPUTE_DTYPE == torch.bfloat16
print("compute dtype:", COMPUTE_DTYPE)
torch.manual_seed(SEED)
""")

code(r"""
# 5. Nạp model ĐÚNG MỘT LẦN, chuẩn bị cho k-bit training, gắn LoRA
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training

if "model" in globals():
    raise RuntimeError("Model đã được nạp trong phiên này. Restart session rồi chạy lại từ đầu để tránh nạp hai lần.")

tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
tokenizer.padding_side = "right"
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token
assert tokenizer.eos_token == "<|im_end|>", tokenizer.eos_token

model = AutoModelForCausalLM.from_pretrained(
    MODEL_ID,
    quantization_config=BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=COMPUTE_DTYPE,
    ),
    torch_dtype=COMPUTE_DTYPE,
    device_map={"": 0},
)
model.config.use_cache = False
model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True, gradient_checkpointing_kwargs={"use_reentrant": False})
model = get_peft_model(model, LoraConfig(
    r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
))
model.print_trainable_parameters()
# Tham số LoRA phải là FP32 để GradScaler của FP16 hoạt động (lỗi lệch dtype của notebook cũ).
bad = {p.dtype for p in model.parameters() if p.requires_grad and p.dtype != torch.float32}
assert not bad, f"Tham số huấn luyện có dtype {bad}"
print(f"VRAM sau khi nạp: {torch.cuda.memory_allocated() / 2**30:.2f} GB")
""")

code(r"""
# 6. Dữ liệu: tách prompt/completion, chọn max_length từ độ dài THỰC của toàn bộ tập train
from datasets import Dataset

def load_split(name):
    with open(DATA / f"{name}.jsonl", encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]

def featurize(examples):
    rows = []
    for ex in examples:
        pc = to_prompt_completion(ex, tokenizer.apply_chat_template, tokenizer.eos_token)
        prompt_ids = tokenizer(pc["prompt"], add_special_tokens=False)["input_ids"]
        completion_ids = tokenizer(pc["completion"], add_special_tokens=False)["input_ids"]
        rows.append(build_features(prompt_ids, completion_ids))
    return rows

train_rows, val_rows = featurize(load_split("train")), featurize(load_split("val"))
plan = choose_max_length([len(r["input_ids"]) for r in train_rows], cap=TOKEN_CAP)
print(f"train: {len(train_rows)} mẫu, dài nhất {plan.longest_kept} token, p99 {plan.percentile_99}, max_length={plan.max_length}")
print(f"Loại vì dài hơn {TOKEN_CAP} token: {len(plan.dropped_indices)} mẫu train")
train_rows = [train_rows[i] for i in plan.kept_indices]
val_kept = [r for r in val_rows if len(r["input_ids"]) <= plan.max_length]
print(f"Loại vì quá dài: {len(val_rows) - len(val_kept)} mẫu val")
val_rows = val_kept
assert_no_truncation([len(r["input_ids"]) for r in train_rows + val_rows], plan.max_length)
train_ds, val_ds = Dataset.from_list(train_rows), Dataset.from_list(val_rows)
sample = train_rows[0]
print("Token tính loss ở mẫu đầu:", sum(l != -100 for l in sample["labels"]), "/", len(sample["labels"]))
""")

code(r"""
# 7. Huấn luyện: loss chỉ trên phần trả lời, eval theo bước, giữ checkpoint có eval loss tốt nhất
import math
from transformers import DataCollatorForSeq2Seq, Trainer, TrainingArguments

# Số bước warmup tính tay (5% tổng số bước): transformers 5 đã bỏ tham số tỷ lệ warmup.
TOTAL_STEPS = math.ceil(len(train_ds) / GRAD_ACCUM) * EPOCHS
WARMUP_STEPS = max(1, round(0.05 * TOTAL_STEPS))
print("tổng số bước:", TOTAL_STEPS, "| warmup:", WARMUP_STEPS)
args = TrainingArguments(
    output_dir="/content/checkpoints",
    num_train_epochs=EPOCHS,
    per_device_train_batch_size=1,
    per_device_eval_batch_size=1,
    gradient_accumulation_steps=GRAD_ACCUM,
    learning_rate=LEARNING_RATE,
    lr_scheduler_type="cosine",
    warmup_steps=WARMUP_STEPS,
    optim="paged_adamw_8bit",
    fp16=not USE_BF16,
    bf16=USE_BF16,
    logging_steps=5,
    eval_strategy="steps",
    eval_steps=EVAL_STEPS,
    save_strategy="steps",
    save_steps=EVAL_STEPS,
    save_total_limit=3,
    load_best_model_at_end=True,
    metric_for_best_model="eval_loss",
    greater_is_better=False,
    gradient_checkpointing=True,
    gradient_checkpointing_kwargs={"use_reentrant": False},
    report_to="none",
    seed=SEED,
)
trainer = Trainer(
    model=model,
    args=args,
    train_dataset=train_ds,
    eval_dataset=val_ds,
    data_collator=DataCollatorForSeq2Seq(tokenizer, label_pad_token_id=-100, pad_to_multiple_of=8),
)
result = trainer.train()
print(result)
print("Checkpoint tốt nhất:", trainer.state.best_model_checkpoint, "eval_loss:", trainer.state.best_metric)
ADAPTER_DIR = f"{OUTPUT_DIR}/adapter"
trainer.model.save_pretrained(ADAPTER_DIR)
tokenizer.save_pretrained(ADAPTER_DIR)
Path(f"{OUTPUT_DIR}/log_history.json").write_text(json.dumps(trainer.state.log_history, indent=1), encoding="utf-8")
(Path(ADAPTER_DIR) / "TRAINING_DATA_MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
print("Đã lưu adapter vào", ADAPTER_DIR)
""")

code(r"""
# 8. Đánh giá bằng CÙNG bộ đo cho model gốc và model có adapter, in bảng so sánh
import contextlib

model.eval()
model.config.use_cache = True
USE_ADAPTER = {"on": True}

def chat_fn(messages, max_tokens, temperature):
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    inputs = tokenizer(text, return_tensors="pt", add_special_tokens=False).to(model.device)
    ctx = contextlib.nullcontext() if USE_ADAPTER["on"] else model.disable_adapter()
    with ctx, torch.no_grad():
        out = model.generate(
            **inputs,
            max_new_tokens=max_tokens,
            do_sample=temperature > 0,
            temperature=temperature if temperature > 0 else None,
            top_p=0.9 if temperature > 0 else None,
            pad_token_id=tokenizer.pad_token_id,
        )
    return tokenizer.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)

base_url, stop_server = start_chat_server(chat_fn)
summaries = {}
try:
    for label, on in (("base", False), ("adapter", True)):
        USE_ADAPTER["on"] = on
        summaries[label] = run_eval(EvalConfig(
            base_url=base_url, model=f"{MODEL_ID}{'+adapter' if on else ''}", label=label,
            test_path=DATA / "test.records.jsonl", train_path=DATA / "train.records.jsonl",
            out_dir=Path(OUTPUT_DIR) / "eval", limit=EVAL_LIMIT, timeout_s=600,
        ))
finally:
    stop_server()

keys = ["json_valid_first_rate", "json_valid_after_retries_rate", "structure_pass_rate", "self_check_agreement",
        "grounded_rate", "lexical_support_rate", "longest_correct_rate", "train_overlap_rate", "latency_total_median_s"]
print(f"{'chỉ số':34} {'gốc':>10} {'adapter':>10}")
for k in keys:
    b, a = summaries["base"]["metrics"][k], summaries["adapter"]["metrics"][k]
    print(f"{k:34} {b if b is not None else '—':>10} {a if a is not None else '—':>10}")
use_it, reason = adapter_wins(summaries["base"]["metrics"], summaries["adapter"]["metrics"])
print("\nQUYẾT ĐỊNH:", reason)
Path(f"{OUTPUT_DIR}/comparison.json").write_text(json.dumps({"summaries": summaries, "use_adapter": use_it, "reason": reason}, ensure_ascii=False, indent=1), encoding="utf-8")
""")

md(r"""
## Xuất sang Ollama

Chỉ làm bước này nếu quyết định ở cell 8 là **dùng adapter**. Cell 9 giải phóng model 4-bit rồi nạp
lại model gốc ở FP16 **trên CPU** để gộp (gộp vào trọng số 4-bit làm giảm chất lượng). `Qwen3-4B`
FP16 cần ~8 GB RAM; runtime T4 thường có ~12 GB. Với 8B cần runtime RAM cao.
""")

code(r"""
# 9. Gộp adapter vào model gốc (CPU, FP16)
import gc, psutil
from peft import PeftModel

del trainer, model
gc.collect(); torch.cuda.empty_cache()
print(f"RAM trống: {psutil.virtual_memory().available / 2**30:.1f} GB")
base_fp16 = AutoModelForCausalLM.from_pretrained(MODEL_ID, torch_dtype=torch.float16, device_map={"": "cpu"}, low_cpu_mem_usage=True)
merged = PeftModel.from_pretrained(base_fp16, ADAPTER_DIR).merge_and_unload()
MERGED_DIR = "/content/merged"
merged.save_pretrained(MERGED_DIR, safe_serialization=True)
tokenizer.save_pretrained(MERGED_DIR)
del merged, base_fp16; gc.collect()
print("Đã gộp vào", MERGED_DIR)
""")

code(r"""
# 10. Chuyển sang GGUF bằng llama.cpp và lưu lên Drive
!git clone --depth 1 https://github.com/ggml-org/llama.cpp /content/llama.cpp
%pip install -q -r /content/llama.cpp/requirements/requirements-convert_hf_to_gguf.txt
GGUF_NAME = f"examai-{MODEL_ID.split('/')[-1].lower()}-{GGUF_OUTTYPE}.gguf"
!python /content/llama.cpp/convert_hf_to_gguf.py {MERGED_DIR} --outfile /content/{GGUF_NAME} --outtype {GGUF_OUTTYPE}
!cp /content/{GGUF_NAME} {OUTPUT_DIR}/
print("GGUF:", f"{OUTPUT_DIR}/{GGUF_NAME}")
""")

md(r"""
## Nạp vào Ollama (trên máy Windows)

1. Tải file `.gguf` từ `MyDrive/examai/qlora-…/` về, ví dụ `C:\models\`.
2. Lấy template chat của model gốc để model fine-tune dùng đúng định dạng hội thoại Qwen3:

   ```powershell
   ollama show qwen3:4b --modelfile > C:\models\Modelfile
   ```

3. Mở `C:\models\Modelfile`, thay dòng `FROM …` bằng `FROM ./examai-qwen3-4b-q8_0.gguf`
   (giữ nguyên `TEMPLATE`, `PARAMETER`, `LICENSE`).
4. Tạo model:

   ```powershell
   cd C:\models
   ollama create examai-qwen3-4b-ft -f Modelfile
   # Nếu xuất f16: ollama create examai-qwen3-4b-ft -q q4_K_M -f Modelfile
   ```

5. Đo lại bằng đúng lệnh baseline, chỉ đổi tên model:

   ```powershell
   cd ml
   .venv\Scripts\python -m examai_ml eval --base-url http://127.0.0.1:11434/v1 --model examai-qwen3-4b-ft --label adapter --report ..\docs\AI_EVAL_REPORT.md
   ```

6. Chỉ khi model mới thắng theo quy tắc ở đầu notebook, đặt `AI_MODEL=examai-qwen3-4b-ft` trong
   `.env` và khởi động lại API + worker.
""")


def build() -> dict:
    cells = []
    for index, (kind, text) in enumerate(CELLS):
        cell = {"cell_type": kind, "id": f"cell-{index:02d}", "metadata": {}, "source": text.splitlines(keepends=True)}
        if kind == "code":
            cell.update({"execution_count": None, "outputs": []})
        cells.append(cell)
    return {
        "cells": cells,
        "metadata": {
            "accelerator": "GPU",
            "colab": {"gpuType": "T4", "provenance": []},
            "kernelspec": {"display_name": "Python 3", "name": "python3"},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }


if __name__ == "__main__":
    out = Path(__file__).with_name("examai_qlora.ipynb")
    out.write_text(json.dumps(build(), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(out)
