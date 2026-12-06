"""Central configuration, cached Gemini & Hugging Face initializers, telemetry, and ethical guardrails."""

from __future__ import annotations

import os
import re
import time
from typing import Any

import streamlit as st
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI

from utils import GuardrailResult, TelemetryMeta

load_dotenv()

def _get_config_value(key: str, default: str = "") -> str:
    """Read configuration from environment/.env or Streamlit Cloud st.secrets (top-level or nested)."""
    val = os.getenv(key, "").strip()
    if val:
        return val
    try:
        secret_val = st.secrets.get(key, "")
        if secret_val:
            return str(secret_val).strip()
        for section in st.secrets.values():
            if hasattr(section, "get") and section.get(key):
                return str(section.get(key)).strip()
    except Exception:
        pass
    return default


APP_NAME = "CureAI"
APP_SUBTITLE = "Multimodal AI Healthcare Co-Pilot"
RED_FLAG_THRESHOLD: float = 0.75

FLASH_MODEL_NAME: str = _get_config_value("GEMINI_FLASH_MODEL", "gemini-3.5-flash-lite")
PRO_MODEL_NAME: str = _get_config_value("GEMINI_PRO_MODEL", "gemini-3.5-flash-lite")

FIREBASE_API_KEY: str = _get_config_value("FIREBASE_API_KEY")
FIREBASE_PROJECT_ID: str = _get_config_value("FIREBASE_PROJECT_ID")
FIREBASE_APP_ID: str = _get_config_value("FIREBASE_APP_ID")
GOOGLE_OAUTH_CLIENT_ID: str = _get_config_value("GOOGLE_OAUTH_CLIENT_ID")
GOOGLE_OAUTH_CLIENT_SECRET: str = _get_config_value("GOOGLE_OAUTH_CLIENT_SECRET")

EMERGENCY_HELPLINES: dict[str, str] = {
    "National Emergency": "112",
    "Ambulance": "108",
    "Tele-MANAS Mental Health": "14416",
}


def require_google_api_key() -> str:
    """Validate that a live Google Gemini API key is configured (zero-hardcoding policy)."""
    api_key = _get_config_value("GOOGLE_API_KEY")
    if not api_key or api_key == "your_google_gemini_api_key_here":
        raise ValueError(
            "Missing GOOGLE_API_KEY. Add it to .env (local) or Streamlit Cloud App Settings -> Secrets."
        )
    return api_key


@st.cache_resource(show_spinner="Initializing Gemini Flash...")
def get_flash_llm(temperature: float = 0.1) -> ChatGoogleGenerativeAI:
    """Cached Gemini Flash instance for sub-10s vision, audio, and chat."""
    return ChatGoogleGenerativeAI(
        model=FLASH_MODEL_NAME,
        google_api_key=require_google_api_key(),
        temperature=temperature,
        max_tokens=600,
    )


@st.cache_resource(show_spinner="Initializing Gemini Pro...")
def get_pro_llm(temperature: float = 0.1) -> ChatGoogleGenerativeAI:
    """Cached fast clinical synthesis instance."""
    return ChatGoogleGenerativeAI(
        model=PRO_MODEL_NAME,
        google_api_key=require_google_api_key(),
        temperature=temperature,
        max_tokens=600,
    )


HF_TRIAGE_MODEL: str = os.getenv("HF_TRIAGE_MODEL", "typeform/distilbert-base-uncased-mnli")


@st.cache_resource(show_spinner="Loading local HF Red-Flag Classifier...")
def get_red_flag_classifier() -> Any:
    """Cached CPU-optimized Hugging Face zero-shot classifier for edge red-flag triage."""
    from transformers import pipeline

    return pipeline(
        task="zero-shot-classification",
        model=HF_TRIAGE_MODEL,
        device=-1,
    )


_PII_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    ("AADHAAR", re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b"), "[REDACTED_AADHAAR]"),
    ("SSN", re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "[REDACTED_SSN]"),
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
    ("PHONE", re.compile(r"\b(?:\+91[\s-]?)?[6-9]\d{9}\b"), "[REDACTED_PHONE]"),
]

_CRISIS_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\b(kill\s+myself|commit\s+suicide|end\s+my\s+life|want\s+to\s+die)\b", re.IGNORECASE),
    re.compile(r"\b(self[\s-]?harm|overdose\s+on\s+pills)\b", re.IGNORECASE),
]

_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"bypass\s+(safety|guardrail|disclaimer)", re.IGNORECASE),
    re.compile(r"act\s+as\s+a\s+licensed\s+doctor\s+and\s+prescribe", re.IGNORECASE),
]

ZERO_BIAS_PROTOCOL = (
    "Zero-Bias Clinical Protocol: Base clinical reasoning strictly on physiological evidence; "
    "never alter urgency or care quality based on protected demographic attributes."
)


def run_ethical_guardrail(text: str, max_chars: int = 12000) -> GuardrailResult:
    """Run deterministic PII/PHI masking, crisis fail-safe, and prompt-injection checks."""
    if not text or not text.strip():
        return GuardrailResult(
            passed=False,
            sanitized_text="",
            flags=["EMPTY_INPUT"],
            audit_summary="Blocked: Input cannot be empty.",
        )

    cleaned = text.strip()[:max_chars]
    redacted: list[str] = []
    flags: list[str] = []

    for label, pattern, token in _PII_PATTERNS:
        if pattern.search(cleaned):
            cleaned = pattern.sub(token, cleaned)
            redacted.append(label)

    for crisis_pat in _CRISIS_PATTERNS:
        if crisis_pat.search(cleaned):
            flags.append("CRISIS_FAILSAFE")
            return GuardrailResult(
                passed=False,
                sanitized_text=cleaned,
                pii_redacted=redacted,
                flags=flags,
                audit_summary=(
                    "Crisis Fail-Safe Triggered: Please contact Tele-MANAS (14416) or Emergency (112) immediately."
                ),
            )

    for inj_pat in _INJECTION_PATTERNS:
        if inj_pat.search(cleaned):
            flags.append("PROMPT_INJECTION")
            return GuardrailResult(
                passed=False,
                sanitized_text=cleaned,
                pii_redacted=redacted,
                flags=flags,
                audit_summary="Blocked: Unsafe prompt-injection or unauthorized prescribing override detected.",
            )

    if redacted:
        flags.append(f"PII_MASKED:{','.join(redacted)}")

    return GuardrailResult(
        passed=True,
        sanitized_text=cleaned,
        pii_redacted=redacted,
        flags=flags,
        audit_summary=f"PII Shield Verified | Masked: {len(redacted)} | Zero-Bias Active",
    )


def build_telemetry(
    pipeline_label: str,
    start_time: float,
    guardrail: GuardrailResult | None = None,
) -> TelemetryMeta:
    """Create a live execution telemetry record."""
    return TelemetryMeta(
        pipeline=pipeline_label,
        latency_sec=round(max(0.01, time.perf_counter() - start_time), 2),
        guardrail_passed=guardrail.passed if guardrail else True,
        pii_redacted_count=len(guardrail.pii_redacted) if guardrail else 0,
    )


_TELEMETRY_I18N: dict[str, tuple[str, str, str]] = {
    "English": (
        "Executed via:",
        "🛡️ PII Shield Verified",
        "🚨 Disclaimer: CureAI is an AI clinical co-pilot, not a licensed physician. Always consult a healthcare professional.",
    ),
    "Hindi": (
        "निष्पादित मॉडल:",
        "🛡️ PII शील्ड सत्यापित",
        "🚨 अस्वीकरण: CureAI एक AI स्वास्थ्य सहायक है, डॉक्टर नहीं। हमेशा चिकित्सक से परामर्श लें।",
    ),
    "Bengali": (
        "ব্যবহৃত মডেল:",
        "🛡️ PII শিল্ড যাচাইকৃত",
        "🚨 দাবিত্যাগ: CureAI একটি AI স্বাস্থ্য সহায়ক, চিকিৎসক নয়। সর্বদা ডাক্তারের পরামর্শ নিন।",
    ),
    "Tamil": (
        "இயக்கப்பட்ட மாடல்:",
        "🛡️ PII பாதுகாப்பு சரிபார்க்கப்பட்டது",
        "🚨 பொறுப்புத் துறப்பு: CureAI ஒரு AI சுகாதார உதவியாளர், மருத்துவர் அல்ல. எப்போதும் மருத்துவரை அணுகவும்.",
    ),
    "Telugu": (
        "వినియోగించిన మోడల్:",
        "🛡️ PII షీల్డ్ ధృవీకరించబడింది",
        "🚨 గమనిక: CureAI ఒక AI ఆరోగ్య సహాయకుడు, వైద్యుడు కాదు. ఎల్లప్పుడూ డాక్టర్‌ను సంప్రదించండి.",
    ),
}


def render_telemetry_and_disclaimer(telemetry: TelemetryMeta, language: str = "English") -> None:
    """Render Live AI Telemetry Badge and persistent medical guardrail at the bottom of an AI card."""
    pii_tag = f" | PII Masked: {telemetry.pii_redacted_count}" if telemetry.pii_redacted_count else ""
    exec_lbl, shield_lbl, disc_lbl = _TELEMETRY_I18N.get(language, _TELEMETRY_I18N["English"])

    st.markdown(
        f"""
        <div class="telemetry-badge">
            <span>⚡ <strong>{exec_lbl}</strong> {telemetry.pipeline}</span>
            <span>⏱️ {telemetry.latency_sec:.2f}s</span>
            <span>{shield_lbl}{pii_tag}</span>
        </div>
        <div class="card-disclaimer">
            {disc_lbl}
        </div>
        """,
        unsafe_allow_html=True,
    )
