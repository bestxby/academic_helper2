import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

from openai import AsyncOpenAI

from app.config import get_settings

THINK_BLOCK_RE = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)
FENCE_RE = re.compile(r"^```(?:json|markdown|md)?\s*|\s*```$", re.IGNORECASE)


@dataclass(slots=True)
class LLMResponse:
    content: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: int = 0


class LLMClient(Protocol):
    model: str

    async def chat_text(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        max_tokens: int = 2048,
    ) -> LLMResponse: ...

    async def chat_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.1,
        max_tokens: int = 1500,
    ) -> tuple[dict[str, Any], LLMResponse]: ...


def strip_thinking(text: str) -> str:
    cleaned = THINK_BLOCK_RE.sub("", text or "").strip()
    return cleaned


def extract_json_object(text: str) -> dict[str, Any]:
    cleaned = strip_thinking(text)
    cleaned = FENCE_RE.sub("", cleaned).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        candidate = cleaned[start : end + 1]
        parsed = json.loads(candidate)
        if isinstance(parsed, dict):
            return parsed
    raise ValueError(f"Unable to parse JSON object from LLM output: {cleaned[:200]!r}")


class OpenAILLMClient:
    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout: float = 90.0,
    ):
        settings = get_settings()
        self.base_url = (base_url or settings.llm_api_base_url).rstrip("/")
        self.api_key = api_key or settings.llm_api_key or "local-key"
        self.model = model or settings.llm_model
        self.timeout = timeout
        self._client = AsyncOpenAI(
            base_url=self.base_url,
            api_key=self.api_key,
            timeout=self.timeout,
        )

    async def chat_text(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        max_tokens: int = 2048,
    ) -> LLMResponse:
        t0 = time.perf_counter()
        extra_body = {"chat_template_kwargs": {"enable_thinking": False}}
        resp = await self._client.chat.completions.create(
            model=self.model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=temperature,
            max_tokens=max_tokens,
            extra_body=extra_body,
        )
        latency_ms = int((time.perf_counter() - t0) * 1000)
        content = strip_thinking(resp.choices[0].message.content or "")
        usage = resp.usage
        return LLMResponse(
            content=content,
            model=self.model,
            prompt_tokens=int(getattr(usage, "prompt_tokens", 0) or 0),
            completion_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
            total_tokens=int(getattr(usage, "total_tokens", 0) or 0),
            latency_ms=latency_ms,
        )

    async def chat_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.1,
        max_tokens: int = 1500,
    ) -> tuple[dict[str, Any], LLMResponse]:
        first = await self.chat_text(
            system_prompt, user_prompt, temperature=temperature, max_tokens=max_tokens
        )
        try:
            return extract_json_object(first.content), first
        except Exception as err:
            repair_prompt = (
                "你上一次输出不是合法 JSON 对象，请修复并只输出一个合法 JSON 对象，"
                f"不要输出任何额外说明。\n错误信息：{err}\n原始输出：\n{first.content[:1500]}"
            )
            repaired = await self.chat_text(
                "你是严格 JSON 修复器，只返回合法 JSON 对象。",
                repair_prompt,
                temperature=0.0,
                max_tokens=max_tokens,
            )
            parsed = extract_json_object(repaired.content)
            combined = LLMResponse(
                content=repaired.content,
                model=self.model,
                prompt_tokens=first.prompt_tokens + repaired.prompt_tokens,
                completion_tokens=first.completion_tokens + repaired.completion_tokens,
                total_tokens=first.total_tokens + repaired.total_tokens,
                latency_ms=first.latency_ms + repaired.latency_ms,
            )
            return parsed, combined


def verifier_client_for(default: LLMClient) -> LLMClient:
    settings = get_settings()
    if settings.verifier_llm_api_base_url and settings.verifier_llm_model:
        return OpenAILLMClient(
            base_url=settings.verifier_llm_api_base_url,
            api_key=settings.verifier_llm_api_key or settings.llm_api_key,
            model=settings.verifier_llm_model,
        )
    return default


class FakeLLMClient:
    """Deterministic test double for offline workflow unit tests."""

    def __init__(
        self,
        responder: Callable[[str, str], str] | None = None,
        model: str = "fake-llm",
    ):
        self.model = model
        self._responder = responder
        self.calls: list[tuple[str, str]] = []

    async def chat_text(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        max_tokens: int = 2048,
    ) -> LLMResponse:
        self.calls.append((system_prompt, user_prompt))
        content = self._responder(system_prompt, user_prompt) if self._responder else "{}"
        return LLMResponse(
            content=content,
            model=self.model,
            prompt_tokens=100,
            completion_tokens=80,
            total_tokens=180,
            latency_ms=5,
        )

    async def chat_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.1,
        max_tokens: int = 1500,
    ) -> tuple[dict[str, Any], LLMResponse]:
        resp = await self.chat_text(
            system_prompt, user_prompt, temperature=temperature, max_tokens=max_tokens
        )
        return extract_json_object(resp.content), resp
