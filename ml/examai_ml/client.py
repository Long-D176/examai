"""Client tối giản cho endpoint tương thích OpenAI (`/v1/chat/completions`), chỉ dùng thư viện chuẩn.

Mặc định chỉ chấp nhận máy cục bộ (không gửi học liệu ra ngoài). URL khác cần
allow_remote=True một cách tường minh.
"""

from __future__ import annotations

import ipaddress
import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from urllib.parse import urlparse

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}


class RemoteEndpointRefused(ValueError):
    pass


class ProviderError(RuntimeError):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail


def is_local_url(url: str, extra_hosts: set[str] | None = None) -> bool:
    host = (urlparse(url).hostname or "").lower()
    if not host:
        return False
    if host in LOCAL_HOSTS or (extra_hosts and host in extra_hosts):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


@dataclass
class ChatResult:
    content: str
    latency_s: float
    usage: dict = field(default_factory=dict)
    finish_reason: str | None = None
    used_schema: bool = False


class ChatClient:
    def __init__(self, base_url: str, model: str, api_key: str = "", timeout_s: float = 180.0, allow_remote: bool = False):
        if not is_local_url(base_url) and not allow_remote:
            raise RemoteEndpointRefused(f"Từ chối endpoint không phải máy cục bộ: {urlparse(base_url).hostname}")
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.timeout_s = timeout_s
        # None = chưa biết; False = endpoint đã từ chối response_format kiểu json_schema.
        self.schema_supported: bool | None = None

    def _post(self, body: dict) -> dict:
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"content-type": "application/json", **({"authorization": f"Bearer {self.api_key}"} if self.api_key else {})},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise ProviderError(f"HTTP_{exc.code}", exc.read()[:200].decode("utf-8", "replace")) from exc
        except (TimeoutError, OSError) as exc:  # socket.timeout là TimeoutError
            if isinstance(exc, TimeoutError) or "timed out" in str(exc):
                raise ProviderError("PROVIDER_TIMEOUT") from exc
            raise ProviderError("PROVIDER_UNREACHABLE", str(exc)[:200]) from exc
        except json.JSONDecodeError as exc:
            raise ProviderError("PROVIDER_BAD_RESPONSE") from exc

    def chat(self, messages: list[dict], *, schema: dict | None = None, schema_name: str = "mcq", temperature: float = 0.7, max_tokens: int = 1024) -> ChatResult:
        body: dict = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            # Tắt chế độ suy nghĩ của Qwen3: Ollama đọc reasoning_effort, vLLM/llama.cpp đọc chat_template_kwargs.
            "reasoning_effort": "none",
            "chat_template_kwargs": {"enable_thinking": False},
        }
        use_schema = schema is not None and self.schema_supported is not False
        if use_schema:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": schema_name, "strict": True, "schema": schema}}
        start = time.perf_counter()
        try:
            data = self._post(body)
        except ProviderError as exc:
            if use_schema and exc.code in {"HTTP_400", "HTTP_422"}:
                # Endpoint không hỗ trợ json_schema: nhớ lại và gọi lại không có ràng buộc.
                self.schema_supported = False
                body.pop("response_format")
                data = self._post(body)
                use_schema = False
            else:
                raise
        latency = time.perf_counter() - start
        if use_schema:
            self.schema_supported = True
        try:
            choice = data["choices"][0]
            content = choice["message"].get("content") or ""
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError("PROVIDER_BAD_RESPONSE") from exc
        return ChatResult(content, latency, data.get("usage") or {}, choice.get("finish_reason"), use_schema)
