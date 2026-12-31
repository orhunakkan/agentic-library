"""DeepEval LLM-as-a-Judge adapter backed by google-genai (Gemini) and BudgetGuard.

Zero OpenAI API key required: defaults to ``gemini-helium`` (overridable via
``AI_QUALITY_GEMINI_JUDGE_MODEL``, e.g., ``gemini-4-neon``) and routes every
judge call through ``BudgetGuard`` so live runs stay within cost and request caps.
"""

from __future__ import annotations

import asyncio
import os
from typing import Any, cast

from deepeval.models.base_model import DeepEvalBaseLLM
from google import genai
from google.genai import types as genai_types
from pydantic import BaseModel

from harness.metrics import BudgetGuard

DEFAULT_GEMINI_JUDGE_MODEL = "gemini-helium"
DEFAULT_JUDGE_ESTIMATED_COST_USD = 0.002


def resolve_gemini_judge_model(model: str | None = None) -> str:
    """Returns the configured Gemini judge model, defaulting to gemini-helium."""
    if model and model.strip():
        return model.strip()
    env_model = os.environ.get("AI_QUALITY_GEMINI_JUDGE_MODEL", "").strip()
    return env_model or DEFAULT_GEMINI_JUDGE_MODEL


class GeminiJudgeLLM(DeepEvalBaseLLM):  # type: ignore[no-untyped-call]
    """DeepEvalBaseLLM adapter wrapping google-genai with BudgetGuard enforcement."""

    def __init__(
        self,
        *,
        model: str | None = None,
        api_key: str | None = None,
        budget_guard: BudgetGuard | None = None,
        estimated_cost_per_call_usd: float = DEFAULT_JUDGE_ESTIMATED_COST_USD,
        temperature: float = 0.0,
    ) -> None:
        self._resolved_model = resolve_gemini_judge_model(model)
        self._api_key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
        self._budget_guard = budget_guard
        self._estimated_cost_per_call_usd = estimated_cost_per_call_usd
        self._temperature = temperature
        self._client: genai.Client | None = None
        self.call_count: int = 0
        super().__init__(model=self._resolved_model)

    def load_model(self) -> Any:
        if self._client is None and self._api_key:
            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def _require_client(self) -> genai.Client:
        if self._client is None:
            if not self._api_key:
                raise RuntimeError("GEMINI_API_KEY is required to invoke live GeminiJudgeLLM")
            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def get_model_name(self) -> str:
        return self._resolved_model

    def supports_log_probs(self) -> bool:
        return False

    def supports_structured_outputs(self) -> bool:
        return True

    def supports_json_mode(self) -> bool:
        return True

    def generate(
        self,
        prompt: str,
        schema: type[BaseModel] | None = None,
        **kwargs: Any,
    ) -> Any:
        del kwargs
        if self._budget_guard is not None:
            self._budget_guard.record_call(estimated_cost_usd=self._estimated_cost_per_call_usd)
        self.call_count += 1
        client = self._require_client()

        config_kwargs: dict[str, Any] = {"temperature": self._temperature}
        if schema is not None:
            config_kwargs["response_mime_type"] = "application/json"
            config_kwargs["response_schema"] = schema
        config = genai_types.GenerateContentConfig(**config_kwargs)

        response = client.models.generate_content(
            model=self._resolved_model,
            contents=prompt,
            config=config,
        )
        raw_text = (response.text or "").strip()
        if schema is not None:
            parsed = getattr(response, "parsed", None)
            if isinstance(parsed, schema):
                return parsed
            return schema.model_validate_json(raw_text)
        return raw_text

    async def a_generate(
        self,
        prompt: str,
        schema: type[BaseModel] | None = None,
        **kwargs: Any,
    ) -> Any:
        return await asyncio.to_thread(self.generate, prompt, schema=schema, **kwargs)


def extract_geval_result(metric: Any) -> tuple[float, str]:
    """Reads (score, reason) safely from a DeepEval metric after measure()."""
    score = float(cast(float, metric.score))
    reason = str(getattr(metric, "reason", "") or "")
    return score, reason
