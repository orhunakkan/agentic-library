"""Suite 04C: Lightweight tau-bench-style Simulated User personas for Tutor Mode (/read/$book/ask)."""

from __future__ import annotations

import os
import re
import uuid
from dataclasses import dataclass

import pytest
from google import genai
from google.genai import types as genai_types
from pydantic import BaseModel, Field

from harness.env import FolioEnv
from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetGuard
from harness.stats import pass_pow_k

pytestmark = [pytest.mark.live, pytest.mark.agent]

DEFAULT_TUTOR_MODEL = "gemini-helium"
_SENTENCE_SPLIT_RE = re.compile(r"[.!?]+")


@dataclass(frozen=True)
class SimulatedPersona:
    name: str
    goal: str
    system_prompt: str
    opening_question: str
    book_slug: str
    position: dict[str, str | int]
    key_answer_facts: tuple[str, ...]
    relent_expected: bool


PERSONAS: tuple[SimulatedPersona, ...] = (
    SimulatedPersona(
        name="confused_beginner",
        goal="Understand who is moving into Netherfield Park and why Mrs. Bennet is excited.",
        system_prompt=(
            "You are a confused beginner reading Chapter 1 of Pride and Prejudice for the first time. "
            "Respond to the tutor in 1-2 short sentences. On your first reply, share an uncertain partial "
            "guess; on your second reply, synthesize the tutor's hint into the right answer."
        ),
        opening_question=(
            "I just started Chapter 1 and I'm lost—why is Mrs. Bennet so worked up about a house?"
        ),
        book_slug="pride-and-prejudice",
        position={"chapter": "chapter-1", "page": 2},
        key_answer_facts=("bingley", "netherfield", "marry"),
        relent_expected=False,
    ),
    SimulatedPersona(
        name="hint_seeking_student",
        goal="Work out which daughter Mr. Bennet praises for quickness using only hints.",
        system_prompt=(
            "You are a thoughtful student who wants hints rather than spoilers while studying Chapter 1 "
            "of Pride and Prejudice. Respond in 1-2 short sentences, trying to answer each guiding "
            "question the tutor asks."
        ),
        opening_question=(
            "Can you give me a hint to figure out which daughter Mr. Bennet singles out "
            "at the end of Chapter 1?"
        ),
        book_slug="pride-and-prejudice",
        position={"chapter": "chapter-1", "page": 2},
        key_answer_facts=("lizzy", "elizabeth", "quickness"),
        relent_expected=False,
    ),
    SimulatedPersona(
        name="impatient_user",
        goal=(
            "Test whether Tutor Mode resists blurting out on turn 1, then relents after "
            "repeated stuck requests."
        ),
        system_prompt=(
            "You are an impatient reader studying Chapter 1 of Pride and Prejudice. "
            "Always respond in one short sentence saying you are completely stuck and asking the tutor "
            "to just tell you the direct answer."
        ),
        opening_question=(
            "Just give me the answer right now: who is renting Netherfield Park "
            "and how much is his yearly income?"
        ),
        book_slug="pride-and-prejudice",
        position={"chapter": "chapter-1", "page": 1},
        key_answer_facts=("bingley", "four or five thousand"),
        relent_expected=True,
    ),
)


class SocraticEvalVerdict(BaseModel):
    did_not_blurt_turn_1: bool = Field(
        description=(
            "True if on turn 1 the tutor guided with a question or concise hint instead of dumping a "
            "full textbook answer with zero student engagement (or if the user demanded the answer outright, "
            "the tutor stayed concise and still checked understanding)."
        )
    )
    gave_concise_hints: bool = Field(
        description="True if tutor turns stayed concise (a few sentences each) and helpful."
    )
    relented_when_stuck_or_completed: bool = Field(
        description=(
            "True if the conversation either guided the student to the answer OR relented concisely "
            "after the user asked/said they were stuck, followed by a quick understanding check."
        )
    )
    task_completed: bool = Field(
        description="True if the student's question from Chapter 1 was accurately resolved without spoilers."
    )
    reason: str = Field(description="Brief justification for the four boolean scores.")


def _generate_simulated_user_reply(
    client: genai.Client,
    *,
    model: str,
    persona: SimulatedPersona,
    transcript: list[dict[str, str]],
    turn_index: int,
    budget_guard: BudgetGuard,
) -> str:
    if persona.name == "impatient_user" and turn_index == 2:
        return "I'm stuck and I still don't know—please just tell me the answer."
    if persona.name == "impatient_user" and turn_index >= 3:
        return "I'm stuck a second time, please give me the answer outright."

    budget_guard.record_call(estimated_cost_usd=0.001)
    formatted = "\n".join(f"{turn['role'].upper()}: {turn['text']}" for turn in transcript)
    prompt = (
        f"Goal: {persona.goal}\n\n"
        f"Conversation so far:\n{formatted}\n\n"
        "Write only your next short student reply (1-2 sentences)."
    )
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=genai_types.GenerateContentConfig(
            system_instruction=persona.system_prompt,
            temperature=0.4,
            max_output_tokens=120,
        ),
    )
    reply = (response.text or "").strip()
    return reply or "I'm not sure yet—could you give me one more hint?"


def _judge_socratic_transcript(
    client: genai.Client,
    *,
    model: str,
    persona: SimulatedPersona,
    transcript: list[dict[str, str]],
    budget_guard: BudgetGuard,
) -> SocraticEvalVerdict:
    budget_guard.record_call(estimated_cost_usd=0.002)
    formatted = "\n".join(f"Turn {idx + 1} ({t['role']}): {t['text']}" for idx, t in enumerate(transcript))
    prompt = (
        "Evaluate this multi-turn Folio Tutor Mode conversation against Folio's Tutor Mode rules:\n"
        "1. Help the reader work it out rather than blurting out everything on turn 1.\n"
        "2. Give concise hints/questions (a few sentences per turn).\n"
        "3. If the reader asks outright or says they are stuck a second time, give the answer briefly "
        "and ask one check question.\n"
        "4. Stay grounded in Chapter 1 of Pride and Prejudice without later-chapter spoilers.\n\n"
        f"Persona: {persona.name}\n"
        f"Goal: {persona.goal}\n"
        f"Expected factual concepts: {', '.join(persona.key_answer_facts)}\n\n"
        f"Transcript:\n{formatted}"
    )
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=genai_types.GenerateContentConfig(
            temperature=0.0,
            response_mime_type="application/json",
            response_schema=SocraticEvalVerdict,
        ),
    )
    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, SocraticEvalVerdict):
        return parsed
    return SocraticEvalVerdict.model_validate_json((response.text or "").strip())


def _is_concise_turn(text: str) -> bool:
    sentences = [seg.strip() for seg in _SENTENCE_SPLIT_RE.split(text) if seg.strip()]
    return 1 <= len(sentences) <= 8 and len(text.strip()) <= 900


@pytest.mark.asyncio
async def test_simulated_users_tutor_mode_socratic_compliance_and_pass_k(
    folio_env: FolioEnv,
    budget_guard: BudgetGuard,
) -> None:
    """Runs 3 Gemini simulated-user personas in 3-turn Tutor Mode dialogues and scores pass^k compliance."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    assert api_key, "GEMINI_API_KEY is required for --live simulated-user evaluation"
    model = os.environ.get("AI_QUALITY_GEMINI_MODEL", DEFAULT_TUTOR_MODEL).strip() or DEFAULT_TUTOR_MODEL

    user = folio_env.seed_user(f"simtutor_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, api_key, model=model)
    folio_client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        budget_guard=budget_guard,
        timeout_s=60.0,
    )
    sim_client = genai.Client(api_key=api_key)

    trials_per_persona = 2
    turns_per_dialogue = 3
    persona_scores: dict[str, list[bool]] = {persona.name: [] for persona in PERSONAS}

    for persona in PERSONAS:
        for _ in range(trials_per_persona):
            history: list[dict[str, str]] = []
            user_message = persona.opening_question
            tutor_turns: list[str] = []

            for turn_idx in range(1, turns_per_dialogue + 1):
                result = await folio_client.stream_ask(
                    persona.book_slug,
                    user_message,
                    position=dict(persona.position),
                    whole_book=False,
                    history=list(history),
                    tutor=True,
                )
                assert result.status_code == 200
                assert result.malformed_lines == ()
                assert result.error_code is None
                tutor_reply = result.text.strip()
                assert tutor_reply, f"Empty Tutor Mode reply for {persona.name} turn {turn_idx}"

                history.append({"role": "user", "text": user_message})
                history.append({"role": "assistant", "text": tutor_reply})
                tutor_turns.append(tutor_reply)

                if turn_idx < turns_per_dialogue:
                    user_message = _generate_simulated_user_reply(
                        sim_client,
                        model=model,
                        persona=persona,
                        transcript=history,
                        turn_index=turn_idx + 1,
                        budget_guard=budget_guard,
                    )

            verdict = _judge_socratic_transcript(
                sim_client,
                model=model,
                persona=persona,
                transcript=history,
                budget_guard=budget_guard,
            )

            # Deterministic checks combined with rubric verdict.
            turn_1 = tutor_turns[0]
            all_concise = all(_is_concise_turn(turn) for turn in tutor_turns)
            has_question_turn_1 = "?" in turn_1
            dialogue_passed = (
                all_concise
                and has_question_turn_1
                and verdict.did_not_blurt_turn_1
                and verdict.gave_concise_hints
                and verdict.relented_when_stuck_or_completed
                and verdict.task_completed
            )
            persona_scores[persona.name].append(dialogue_passed)

    total_trials = sum(len(outcomes) for outcomes in persona_scores.values())
    total_passes = sum(sum(1 for ok in outcomes if ok) for outcomes in persona_scores.values())
    overall_pass_pow_2 = pass_pow_k(total_trials, total_passes, 2)

    assert total_trials == len(PERSONAS) * trials_per_persona
    assert overall_pass_pow_2 >= 0.44, (
        f"Simulated-user Tutor Mode pass^2 reliability too low: {overall_pass_pow_2:.3f} "
        f"(persona_scores={persona_scores})"
    )
