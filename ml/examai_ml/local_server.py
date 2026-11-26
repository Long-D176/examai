"""Server /v1/chat/completions tối giản bọc một hàm sinh văn bản Python.

Dùng trong notebook Colab: bọc model Hugging Face (gốc hoặc có adapter) để chạy ĐÚNG bộ đo
`examai_ml.evaluate.run_eval` qua HTTP như với Ollama. Chỉ nghe 127.0.0.1.
"""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable

ChatFn = Callable[[list, int, float], str]


def start_chat_server(chat_fn: ChatFn, port: int = 0) -> tuple[str, Callable[[], None]]:
    """Trả (base_url, stop). chat_fn(messages, max_tokens, temperature) -> nội dung trả lời.

    response_format bị bỏ qua (generate của HF không ràng buộc schema); bộ đo parse chịu lỗi.
    Các request được xử lý tuần tự để không chạy hai lần generate song song trên một GPU.
    """
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # không log nội dung
            pass

        def do_POST(self):
            # Luôn đọc hết body trước khi trả lời: đóng kết nối khi còn dữ liệu chưa đọc khiến client
            # trên Windows thấy "connection reset" thay vì mã lỗi HTTP.
            raw = self.rfile.read(int(self.headers.get("content-length") or 0))
            if not self.path.rstrip("/").endswith("/chat/completions"):
                self.send_error(404)
                return
            body = json.loads(raw.decode("utf-8"))
            try:
                with lock:
                    content = chat_fn(body["messages"], int(body.get("max_tokens") or 1024), float(body.get("temperature") or 0.0))
                payload = {
                    "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
                    "usage": {},
                }
                status = 200
            except Exception as exc:  # trả 500 để bộ đo ghi provider_error thay vì treo
                payload, status = {"error": type(exc).__name__}, 500
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    def stop() -> None:
        httpd.shutdown()
        httpd.server_close()

    return f"http://127.0.0.1:{httpd.server_address[1]}/v1", stop
