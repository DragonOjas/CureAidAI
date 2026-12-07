"""LangChain, Gemini, and Hugging Face clinical services for all 6 CureAI MVP features."""

from __future__ import annotations

import base64
import io
import json
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from urllib.parse import urlencode

import requests

from gtts import gTTS
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_core.tools import tool
from langchain_google_genai import ChatGoogleGenerativeAI
from pypdf import PdfReader

try:
    from langchain_classic.agents import AgentExecutor, create_tool_calling_agent
    from langchain_classic.memory import ConversationBufferMemory
except ImportError:  # pragma: no cover - fallback for langchain 0.3.x
    from langchain.agents import AgentExecutor, create_tool_calling_agent
    from langchain.memory import ConversationBufferMemory

from config import (
    FIREBASE_API_KEY,
    FIREBASE_PROJECT_ID,
    FLASH_MODEL_NAME,
    GOOGLE_OAUTH_CLIENT_ID,
    GOOGLE_OAUTH_CLIENT_SECRET,
    PRO_MODEL_NAME,
    RED_FLAG_THRESHOLD,
    ZERO_BIAS_PROTOCOL,
    build_telemetry,
    get_flash_llm,
    get_pro_llm,
    get_red_flag_classifier,
    require_google_api_key,
    run_ethical_guardrail,
)
from utils import (
    CalendarEventSpec,
    CareScheduleResult,
    DrugSafetyReport,
    LabReportExtraction,
    RedFlagResult,
    SOAPNote,
    TelemetryMeta,
    TriageResponse,
    build_ics_string,
)


_SIMPLE_STYLE_RULE = (
    "COMMUNICATION STYLE (CRITICAL): Write for a regular patient, NOT a doctor. "
    "Use very simple, everyday words (6th-grade reading level). Avoid heavy medical jargon; "
    "if you must mention a medical term, explain it simply in parentheses. "
    "Keep sentences short and warm. Use short bullet points so it is effortless to read. "
    "If responding in an Indian language, use natural, everyday spoken phrasing."
)

_LANGUAGE_SCRIPT_MAP: dict[str, str] = {
    "English": "English",
    "Hindi": "Hindi (written in Devanagari script, simple everyday spoken Hindi)",
    "Bengali": "Bengali (written in Bengali script, simple everyday spoken Bengali)",
    "Tamil": "Tamil (written in Tamil script, simple everyday spoken Tamil)",
    "Telugu": "Telugu (written in Telugu script, simple everyday spoken Telugu)",
}


_GTTS_LANG_MAP: dict[str, str] = {
    "English": "en",
    "Hindi": "hi",
    "Bengali": "bn",
    "Tamil": "ta",
    "Telugu": "te",
}


def text_to_speech_gtts(text: str, language: str = "English") -> bytes:
    """Convert AI response text into spoken MP3 audio in the selected language via gTTS."""
    clean = re.sub(r"[*_`#>\-]+", " ", text)
    clean = re.sub(r"\s+", " ", clean).strip()
    if not clean:
        raise ValueError("Nothing to read aloud.")
    lang_code = _GTTS_LANG_MAP.get(language, "en")
    buf = io.BytesIO()
    tts = gTTS(text=clean[:3500], lang=lang_code, slow=False)
    tts.write_to_fp(buf)
    buf.seek(0)
    return buf.read()


def _lang_spec(language: str) -> str:
    return _LANGUAGE_SCRIPT_MAP.get(language, language)


def _extract_text(content: Any) -> str:
    """Extract clean plain text from LangChain/Gemini string or multimodal block lists."""
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts = [
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        ]
        return "".join(parts).strip()
    return str(content).strip()


# ---------------------------------------------------------------------------
# Voice-to-Text & Smart Auto-Router
# ---------------------------------------------------------------------------
def transcribe_audio_to_text(
    audio_bytes: bytes,
    mime_type: str = "audio/wav",
    language: str = "English",
) -> tuple[str, TelemetryMeta]:
    """Transcribe spoken audio into plain text using Gemini 1.5 Flash."""
    t0 = time.perf_counter()
    llm = get_flash_llm(temperature=0.0)
    b64_audio = base64.b64encode(audio_bytes).decode("utf-8")
    msg = llm.invoke(
        [
            SystemMessage(
                content=(
                    f"You are a precise medical speech-to-text transcriber. Transcribe the user's audio "
                    f"verbatim in {language}. Output ONLY the transcribed text, with no extra commentary."
                )
            ),
            HumanMessage(
                content=[
                    {"type": "text", "text": "Transcribe this audio."},
                    {"type": "media", "data": b64_audio, "mime_type": mime_type},
                ]
            ),
        ]
    )
    transcript = _extract_text(msg.content)
    telemetry = build_telemetry(f"{FLASH_MODEL_NAME} Voice-to-Text", t0)
    return transcript, telemetry


def detect_clinical_intent(text: str, has_files: bool = False) -> str:
    """Automatically select the best CureAI clinical feature from user input."""
    if has_files:
        return "lab_parser"

    low = text.lower()
    if any(
        kw in low
        for kw in (
            "soap note", "consultation", "transcribe", "scribe",
            "सोप नोट", "परामर्श",
        )
    ):
        return "voice_soap"

    if any(
        kw in low
        for kw in (
            "schedule", "calendar", ".ics", "reminder", "appointment", "follow-up", "followup",
            "शेड्यूल", "कैलेंडर", "रिमाइंडर", "अपॉइंटमेंट",
        )
    ):
        return "scheduler"

    if any(
        kw in low
        for kw in (
            "interaction", "allergy", "allergic", "safe to take", "with metformin", "amoxicillin",
            "ibuprofen", "penicillin", "sulfa", "precautions", "antibiotics", "drug safety",
            "दवा", "एलर्जी", "इंटरैक्शन", "एंटीबायोटिक्स", "सावधानि",
        )
    ):
        return "drug_safety"

    if any(
        kw in low
        for kw in (
            "pain", "fever", "chest", "breath", "shortness", "dizzy", "dizziness", "cough",
            "bleeding", "headache", "rash", "vomiting", "sweats", "symptom", "ache", "fatigue",
            "snake", "bite", "broken", "fracture", "stomach", "acidity", "cold", "burn", "cut",
            "बुखार", "दर्द", "सीने", "सांस", "चक्कर", "खांसी", "लक्षण", "थकान",
            "सांप", "खून", "हड्डी", "चोट", "पेट", "सिरदर्द",
        )
    ):
        return "triage"

    return "copilot"


# ---------------------------------------------------------------------------
# Feature 1: Hybrid Red-Flag Triage Engine (Local HF + Gemini 1.5 Pro)
# ---------------------------------------------------------------------------
def run_hybrid_triage(
    symptom_text: str,
    patient_profile: dict[str, Any] | None = None,
    language: str = "English",
) -> tuple[RedFlagResult, TriageResponse, TelemetryMeta]:
    """Run local HF zero-shot red-flag classification, then Gemini 1.5 Pro structured synthesis."""
    t0 = time.perf_counter()
    guard = run_ethical_guardrail(symptom_text)
    if not guard.passed:
        raise ValueError(guard.audit_summary)

    classifier = get_red_flag_classifier()
    labels = [
        "life-threatening medical emergency requiring immediate ER care",
        "urgent symptom requiring same-day doctor evaluation",
        "routine or mild symptom suitable for home monitoring",
    ]
    hf_out = classifier(guard.sanitized_text, candidate_labels=labels, multi_label=False)
    scores_map = {lbl: round(float(sc), 4) for lbl, sc in zip(hf_out["labels"], hf_out["scores"])}
    emergency_score = scores_map.get(labels[0], 0.0)

    red_flag = RedFlagResult(
        emergency_score=emergency_score,
        top_label=hf_out["labels"][0],
        all_scores=scores_map,
        is_emergency=emergency_score > RED_FLAG_THRESHOLD,
    )

    patient_ctx = ""
    if patient_profile:
        patient_ctx = (
            f"Patient: Age {patient_profile.get('age')}, Sex {patient_profile.get('sex')}, "
            f"Conditions: {', '.join(patient_profile.get('chronic_conditions', []))}, "
            f"Vitals: {patient_profile.get('vitals', {})}."
        )

    lang_instruction = _lang_spec(language)
    llm = ChatGoogleGenerativeAI(
        model=PRO_MODEL_NAME,
        google_api_key=require_google_api_key(),
        temperature=0.1,
        max_tokens=1600,
    ).with_structured_output(TriageResponse)
    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are CureAI, a kind and practical Indian household health helper. "
                f"{ZERO_BIAS_PROTOCOL} {_SIMPLE_STYLE_RULE} "
                "STRICT LANGUAGE RULE: Write EVERY field (clinical_summary, what_to_do, what_to_avoid, "
                "medicines_to_take, when_to_take_medicine, precautions, when_to_see_doctor) 100% in {language} "
                "(keep ONLY urgency_level enum in English).\n"
                "STRICT CLINICAL RULES:\n"
                "1. MINOR EVERYDAY ISSUES (e.g., mild fever, acidity/gas, cough/cold, mild skin allergy, dehydration): "
                "Fill ALL 6 parts clearly: what_to_do, what_to_avoid, medicines_to_take (suggest ONLY safe, specific OTC "
                "medicines/remedies that directly match the user's exact symptoms after checking patient allergies — NEVER "
                "default to Paracetamol/Dolo/Crocin unless the user actually has fever, headache, or body pain), "
                "when_to_take_medicine (exact timing e.g. after food, before meals, or bedtime, and gap between doses), "
                "precautions, and when_to_see_doctor.\n"
                "2. SERIOUS OR EMERGENCY CASES (e.g., snake bite, broken leg/fracture, heavy bleeding, chest pain, breathing trouble): "
                "Set urgency_level='EMERGENCY' (or 'URGENT'). In medicines_to_take, clearly state 'Do NOT take any home medicines' "
                "(translated into {language}). Give immediate emergency first-aid steps in what_to_do and what_to_avoid, and urge "
                "going to the hospital or calling 112 / 108 immediately in when_to_see_doctor.\n"
                "Local HF Red-Flag Signal: is_emergency={is_emergency}, score={score}.",
            ),
            ("human", "{patient_ctx}\n\nReported Symptoms:\n{symptoms}\n\nRespond strictly in {language}."),
        ]
    )
    triage_res: TriageResponse = (prompt | llm).invoke(
        {
            "language": lang_instruction,
            "is_emergency": red_flag.is_emergency,
            "score": red_flag.emergency_score,
            "patient_ctx": patient_ctx,
            "symptoms": guard.sanitized_text,
        }
    )
    telemetry = build_telemetry(f"Local HF BART-MNLI + {PRO_MODEL_NAME}", t0, guard)
    return red_flag, triage_res, telemetry


# ---------------------------------------------------------------------------
# Feature 2: Lab Report Vision & PDF Parser (Gemini 1.5 Flash)
# ---------------------------------------------------------------------------
def parse_lab_report(
    file_bytes: bytes,
    filename: str,
    mime_type: str,
    language: str = "English",
) -> tuple[LabReportExtraction, TelemetryMeta]:
    """Extract structured biomarkers from a blood test image or PDF."""
    t0 = time.perf_counter()
    lang_instruction = _lang_spec(language)
    # Dedicated high-token instance so multi-page PDFs never truncate JSON mid-output
    llm = ChatGoogleGenerativeAI(
        model=FLASH_MODEL_NAME,
        google_api_key=require_google_api_key(),
        temperature=0.0,
        max_tokens=4096,
    ).with_structured_output(LabReportExtraction)
    sys_msg = SystemMessage(
        content=(
            "You are a friendly lab report helper for patients. "
            f"{ZERO_BIAS_PROTOCOL} {_SIMPLE_STYLE_RULE} "
            "FIRST, write a thorough, detailed `overall_summary` (4-6 clear, simple sentences) covering: "
            "(1) what type of tests were performed, (2) which key values are normal vs HIGH/LOW/CRITICAL, "
            "(3) what the abnormal findings mean in everyday language, and (4) the overall health picture.\n"
            "THEN extract up to the 18 most important biomarkers (prioritize any HIGH/LOW/CRITICAL results first, "
            "plus key staples like HbA1c, Glucose, Hemoglobin, Iron, Lipid, Thyroid, Kidney/Liver). "
            "Keep each clinical_note to 1 short sentence. Never invent values not present in the document.\n"
            "ALSO fill the 6 practical patient guidance fields based on the report findings:\n"
            "- what_to_do (simple lifestyle/diet/hydration steps)\n"
            "- what_to_avoid (foods or habits to avoid based on the report)\n"
            "- medicines_to_take (specific dietary support, supplements, or targeted medicines ONLY relevant to the "
            "actual abnormal findings in this report — e.g. iron-rich support for low iron, vitamin D for deficiency, "
            "or 'Discuss targeted prescription medicines with your doctor'; NEVER suggest unrelated fever/painkillers)\n"
            "- when_to_take_medicine (best timing, e.g. after meals or morning)\n"
            "- precautions (key safety precautions)\n"
            "- when_to_see_doctor (clear signs or abnormal values needing prompt doctor review)\n"
            f"STRICT LANGUAGE RULE: Write overall_summary, every clinical_note, and ALL 6 guidance fields 100% in {lang_instruction}."
        )
    )

    if filename.lower().endswith(".pdf") or mime_type == "application/pdf":
        reader = PdfReader(io.BytesIO(file_bytes))
        raw_text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
        if raw_text:
            guard = run_ethical_guardrail(raw_text, max_chars=40000)
            if not guard.passed:
                raise ValueError(guard.audit_summary)
            extraction: LabReportExtraction = llm.invoke(
                [sys_msg, HumanMessage(content=f"Extract biomarkers from this lab report:\n\n{guard.sanitized_text}")]
            )
            telemetry = build_telemetry(f"pypdf + {FLASH_MODEL_NAME}", t0, guard)
            return extraction, telemetry

        # Scanned/image-based PDF fallback: send PDF directly to Gemini multimodal
        b64_pdf = base64.b64encode(file_bytes).decode("utf-8")
        extraction = llm.invoke(
            [
                sys_msg,
                HumanMessage(
                    content=[
                        {"type": "text", "text": "Extract all biomarkers, values, units, and status from this PDF lab report."},
                        {"type": "media", "data": b64_pdf, "mime_type": "application/pdf"},
                    ]
                ),
            ]
        )
        telemetry = build_telemetry(f"{FLASH_MODEL_NAME} Multimodal PDF", t0)
        return extraction, telemetry

    b64_img = base64.b64encode(file_bytes).decode("utf-8")
    extraction = llm.invoke(
        [
            sys_msg,
            HumanMessage(
                content=[
                    {"type": "text", "text": "Extract all biomarkers, values, units, and status from this lab report."},
                    {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64_img}"}},
                ]
            ),
        ]
    )
    telemetry = build_telemetry(f"{FLASH_MODEL_NAME} Vision", t0)
    return extraction, telemetry


# ---------------------------------------------------------------------------
# Feature 3: Ambient Voice-to-SOAP Note Scribe (Gemini 1.5 Flash)
# ---------------------------------------------------------------------------
def transcribe_voice_to_soap(
    audio_bytes: bytes,
    mime_type: str = "audio/wav",
    extra_context: str = "",
    language: str = "English",
) -> tuple[SOAPNote, TelemetryMeta]:
    """Transcribe live audio into a structured clinical SOAP Note."""
    t0 = time.perf_counter()
    guard = None
    ctx_clause = ""
    if extra_context.strip():
        guard = run_ethical_guardrail(extra_context)
        if not guard.passed:
            raise ValueError(guard.audit_summary)
        ctx_clause = f"\nAdditional context: {guard.sanitized_text}"

    llm = get_flash_llm(temperature=0.1).with_structured_output(SOAPNote)
    b64_audio = base64.b64encode(audio_bytes).decode("utf-8")
    soap: SOAPNote = llm.invoke(
        [
            SystemMessage(
                content=(
                    "You are an Ambient Clinical Documentation Scribe. "
                    f"{ZERO_BIAS_PROTOCOL} "
                    f"Listen to the audio and produce a concise, structured clinical SOAP Note in {language} "
                    "(Subjective, Objective, Assessment, Plan, Follow-up)."
                )
            ),
            HumanMessage(
                content=[
                    {"type": "text", "text": f"Transcribe and format this consultation into a SOAP Note.{ctx_clause}"},
                    {"type": "media", "data": b64_audio, "mime_type": mime_type},
                ]
            ),
        ]
    )
    telemetry = build_telemetry(f"{FLASH_MODEL_NAME} Multimodal Audio", t0, guard)
    return soap, telemetry


# ---------------------------------------------------------------------------
# Feature 4: Drug-to-Drug & Allergy Interaction Checker (Gemini 1.5 Pro)
# ---------------------------------------------------------------------------
def check_drug_interactions(
    new_medications_text: str,
    patient_profile: dict[str, Any] | None = None,
    language: str = "English",
) -> tuple[DrugSafetyReport, TelemetryMeta]:
    """Compare proposed medications against active allergies and current prescriptions."""
    t0 = time.perf_counter()
    guard = run_ethical_guardrail(new_medications_text)
    if not guard.passed:
        raise ValueError(guard.audit_summary)

    allergies = patient_profile.get("allergies", []) if patient_profile else []
    active_meds = patient_profile.get("active_medications", []) if patient_profile else []
    conditions = patient_profile.get("chronic_conditions", []) if patient_profile else []

    active_str = ", ".join(f"{m.get('name')} {m.get('dosage')}" for m in active_meds) or "None"
    llm = get_pro_llm(temperature=0.0).with_structured_output(DrugSafetyReport)
    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are CureAI, a helpful medicine safety checker for patients. "
                f"{ZERO_BIAS_PROTOCOL} {_SIMPLE_STYLE_RULE} "
                f"Check the new medicine(s) against the patient's allergies, current medicines, and conditions. "
                f"Explain any risk in very plain, easy-to-understand {language} "
                "(keep severity and overall_risk enum values in English).",
            ),
            (
                "human",
                "Proposed Medication(s): {new_meds}\n"
                "Documented Allergies: {allergies}\n"
                "Current Active Medications: {active_meds}\n"
                "Chronic Conditions: {conditions}",
            ),
        ]
    )
    report: DrugSafetyReport = (prompt | llm).invoke(
        {
            "new_meds": guard.sanitized_text,
            "allergies": ", ".join(allergies) if allergies else "None reported",
            "active_meds": active_str,
            "conditions": ", ".join(conditions) if conditions else "None reported",
            "language": _lang_spec(language),
        }
    )
    telemetry = build_telemetry(f"LangChain Safety Chain + {PRO_MODEL_NAME}", t0, guard)
    return report, telemetry


# ---------------------------------------------------------------------------
# Feature 5: Continuous Health Q&A Chatbot (ConversationBufferMemory)
# ---------------------------------------------------------------------------
def create_copilot_memory() -> ConversationBufferMemory:
    """Initialize ConversationBufferMemory for the Health Q&A Chatbot."""
    return ConversationBufferMemory(memory_key="chat_history", return_messages=True)


def ask_health_copilot(
    user_query: str,
    memory: ConversationBufferMemory,
    patient_profile: dict[str, Any] | None = None,
    language: str = "English",
) -> tuple[str, TelemetryMeta]:
    """Answer open-ended health questions contextually with strict medical guardrails."""
    t0 = time.perf_counter()
    guard = run_ethical_guardrail(user_query)
    if not guard.passed:
        raise ValueError(guard.audit_summary)

    profile_ctx = "No patient profile loaded."
    if patient_profile:
        profile_ctx = (
            f"Patient: {patient_profile.get('name')} ({patient_profile.get('age')}y {patient_profile.get('sex')}), "
            f"Conditions: {', '.join(patient_profile.get('chronic_conditions', []))}, "
            f"Allergies: {', '.join(patient_profile.get('allergies', []))}, "
            f"Meds: {[m.get('name') for m in patient_profile.get('active_medications', [])]}"
        )

    lang_instruction = _lang_spec(language)
    llm = ChatGoogleGenerativeAI(
        model=FLASH_MODEL_NAME,
        google_api_key=require_google_api_key(),
        temperature=0.25,
        max_tokens=1200,
    )
    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are CureAI, a warm, friendly Indian household AI Health Assistant. "
                f"{ZERO_BIAS_PROTOCOL} {_SIMPLE_STYLE_RULE} "
                "STRICT LANGUAGE RULE: Even if earlier chat history was in another language, you MUST write "
                "your ENTIRE response in {language}.\n"
                "FOLLOW-UP & CONTEXT RULE: Review the chat history from THIS conversation (including any uploaded "
                "PDF/image medical reports, biomarker values, or earlier questions in this chat).\n"
                "1) IF the user's question relates to an uploaded report/PDF or an earlier question in THIS chat:\n"
                "   - Make it feel directly connected to that same report/conversation, as if you are calmly explaining "
                "it to them face-to-face in very simple, warm, everyday language.\n"
                "   - Start by directly referencing the relevant report/file, test name, exact value, or previous point "
                "from THIS chat (for example: 'Based on your uploaded report above...' or 'Continuing from your earlier question...').\n"
                "   - Explain clearly WHY it happens and WHAT it means in plain words, and naturally weave in practical "
                "steps (what to do, what to avoid, medicines/timing if relevant, precautions, and when to see a doctor) "
                "so it reads like a natural connected explanation—NOT a separate, generic template.\n"
                "2) IF the user's question is completely unrelated to earlier messages (or this is the first message in the chat):\n"
                "   - Answer it freshly on its own without forcing unrelated past context, using these simple headings "
                "(translated into {language}):\n"
                "   - **Quick Answer** (1 simple sentence)\n"
                "   - **What To Do** (2-3 simple bullets)\n"
                "   - **What To Avoid** (2 simple bullets)\n"
                "   - **Medicines & When To Take** (suggest ONLY safe OTC remedies/medicines specifically matched to the "
                "user's exact question and symptoms, respecting patient allergies, with exact timing e.g. after food or "
                "before meals; NEVER default to Paracetamol/Dolo/Crocin unless fever or pain is actually asked about; "
                "for serious cases, state clearly NOT to take home medicines)\n"
                "   - **Precautions** (1-2 simple bullets)\n"
                "   - **When To Go To The Doctor** (clear warning signs)\n"
                f"Active Patient Context: {profile_ctx}",
            ),
            MessagesPlaceholder(variable_name="chat_history"),
            ("human", "{input}\n\n[Respond strictly in {language} using simple everyday words.]"),
        ]
    )
    history = memory.load_memory_variables({}).get("chat_history", [])
    response = (prompt | llm).invoke(
        {"language": lang_instruction, "chat_history": history, "input": guard.sanitized_text}
    )
    reply_text = _extract_text(response.content)
    memory.save_context({"input": guard.sanitized_text}, {"output": reply_text})

    telemetry = build_telemetry(f"LangChain ConversationBufferMemory + {FLASH_MODEL_NAME}", t0, guard)
    return reply_text, telemetry


# ---------------------------------------------------------------------------
# Feature 6: Agentic Appointment & Calendar Scheduler (@tool Agent + .ics)
# ---------------------------------------------------------------------------
def run_care_scheduler_agent(
    schedule_request: str,
    patient_profile: dict[str, Any] | None = None,
    language: str = "English",
) -> tuple[CareScheduleResult, TelemetryMeta]:
    """Use a LangChain @tool-calling agent to parse timings/follow-ups into an .ics file."""
    t0 = time.perf_counter()
    guard = run_ethical_guardrail(schedule_request)
    if not guard.passed:
        raise ValueError(guard.audit_summary)

    captured: list[CalendarEventSpec] = []

    @tool
    def add_calendar_event(
        title: str,
        description: str,
        hour_24: int = 8,
        minute: int = 0,
        duration_minutes: int = 15,
        recurrence_days: int = 7,
    ) -> str:
        """Schedule a medication reminder or follow-up appointment in the patient's .ics calendar."""
        start_dt = datetime.now().replace(
            hour=max(0, min(23, hour_24)),
            minute=max(0, min(59, minute)),
            second=0,
            microsecond=0,
        ) + timedelta(days=1)
        spec = CalendarEventSpec(
            title=title,
            description=description,
            start_iso=start_dt.isoformat(),
            duration_minutes=max(5, min(240, duration_minutes)),
            recurrence_days=max(1, min(30, recurrence_days)),
        )
        captured.append(spec)
        return f"Added '{title}' at {spec.start_iso} for {spec.recurrence_days} day(s)."

    meds_ctx = (
        f"Active Medications: {patient_profile.get('active_medications', [])}"
        if patient_profile
        else "No active medications preloaded."
    )
    patient_name = patient_profile.get("name", "Patient") if patient_profile else "Patient"

    llm = get_flash_llm(temperature=0.0)
    tools = [add_calendar_event]
    prompt = ChatPromptTemplate.from_messages(
        [
            (
                "system",
                "You are CureAI's Agentic Care Scheduler. "
                f"{ZERO_BIAS_PROTOCOL} "
                "Call `add_calendar_event` for each medication dose timing or follow-up appointment "
                f"mentioned in the request/active medications, then summarize the created schedule in {language}.",
            ),
            ("human", "{meds_ctx}\n\nScheduling Request:\n{request}"),
            MessagesPlaceholder(variable_name="agent_scratchpad"),
        ]
    )
    agent = create_tool_calling_agent(llm, tools, prompt)
    executor = AgentExecutor(agent=agent, tools=tools, verbose=False, max_iterations=10)
    out = executor.invoke({"meds_ctx": meds_ctx, "request": f"{guard.sanitized_text}\n[Respond in {_lang_spec(language)}]"})

    ics_text = build_ics_string(captured, patient_name=patient_name) if captured else ""
    result = CareScheduleResult(
        agent_summary=_extract_text(out.get("output", "Schedule generated.")),
        events=captured,
        ics_content=ics_text,
    )
    telemetry = build_telemetry(f"LangChain @tool Agent + {FLASH_MODEL_NAME} + ics", t0, guard)
    return result, telemetry


# ---------------------------------------------------------------------------
# Firebase Authentication (Email, Phone OTP, Google) & Cloud Firestore DB
# ---------------------------------------------------------------------------
def _require_firebase_key() -> str:
    if not FIREBASE_API_KEY:
        raise ValueError(
            "Missing FIREBASE_API_KEY in .env. Please add your Firebase Web API Key to enable login."
        )
    return FIREBASE_API_KEY


_FIREBASE_ERROR_MAP = {
    "INVALID_LOGIN_CREDENTIALS": (
        "Incorrect email or password. If you haven't signed up with email/password yet, "
        "click 'New to CureAI? Create an account' below (or use Google Sign-In / Forgot Password)."
    ),
    "INVALID_PASSWORD": "Incorrect password. Please try again or use 'Forgot Password?'.",
    "EMAIL_NOT_FOUND": "No account found with this email. Click 'New to CureAI? Create an account' below.",
    "INVALID_EMAIL": "Please enter a valid email address.",
    "MISSING_PASSWORD": "Please enter your password.",
    "EMAIL_EXISTS": "An account with this email already exists. Please sign in instead.",
    "USER_DISABLED": "This account has been disabled.",
    "TOO_MANY_ATTEMPTS_TRY_LATER": "Too many failed attempts. Please wait a few minutes or reset your password.",
    "OPERATION_NOT_ALLOWED": "Email/Password sign-in is not enabled in Firebase Authentication.",
}


def _format_firebase_error(raw_msg: str) -> str:
    code = raw_msg.split(":")[0].strip()
    if code in _FIREBASE_ERROR_MAP:
        return _FIREBASE_ERROR_MAP[code]
    if code.startswith("WEAK_PASSWORD"):
        return "Password must be at least 6 characters long."
    return f"Firebase Auth Error: {raw_msg}"


def firebase_email_auth(email: str, password: str, is_signup: bool = False) -> dict[str, Any]:
    """Sign in or create an account using Firebase Email & Password REST API."""
    clean_email = email.strip()
    if not clean_email or "@" not in clean_email:
        raise ValueError("Please enter a valid email address.")
    if not password:
        raise ValueError("Please enter your password.")
    if is_signup and len(password) < 6:
        raise ValueError("Password must be at least 6 characters long.")

    api_key = _require_firebase_key()
    endpoint = "accounts:signUp" if is_signup else "accounts:signInWithPassword"
    url = f"https://identitytoolkit.googleapis.com/v1/{endpoint}?key={api_key}"
    resp = requests.post(
        url,
        json={"email": clean_email, "password": password, "returnSecureToken": True},
        timeout=15,
    )
    data = resp.json()
    if not resp.ok:
        msg = data.get("error", {}).get("message", "Authentication failed")
        raise ValueError(_format_firebase_error(msg))
    return {
        "uid": data["localId"],
        "email": data.get("email", clean_email),
        "id_token": data["idToken"],
        "refresh_token": data.get("refreshToken", ""),
        "provider": "email",
    }


def firebase_send_password_reset(email: str) -> None:
    """Send a password reset email via Firebase Identity Toolkit REST API."""
    clean_email = email.strip()
    if not clean_email or "@" not in clean_email:
        raise ValueError("Please enter your email address above first.")
    api_key = _require_firebase_key()
    url = f"https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key={api_key}"
    resp = requests.post(
        url,
        json={"requestType": "PASSWORD_RESET", "email": clean_email},
        timeout=15,
    )
    data = resp.json()
    if not resp.ok:
        msg = data.get("error", {}).get("message", "Could not send password reset email")
        raise ValueError(_format_firebase_error(msg))


def firebase_send_phone_otp(phone_number: str) -> str:
    """Send SMS OTP verification code via Firebase Phone Auth REST API."""
    api_key = _require_firebase_key()
    url = f"https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key={api_key}"
    resp = requests.post(url, json={"phoneNumber": phone_number.strip()}, timeout=15)
    data = resp.json()
    if not resp.ok:
        msg = data.get("error", {}).get("message", "Failed to send OTP")
        raise ValueError(f"Firebase Phone Error: {msg}")
    return str(data["sessionInfo"])


def get_google_oauth_url(redirect_uri: str = "http://localhost:8501") -> str:
    """Build Google OAuth 2.0 URL (uses code flow if secret is set, else secret-free id_token flow)."""
    if not GOOGLE_OAUTH_CLIENT_ID:
        raise ValueError("Missing GOOGLE_OAUTH_CLIENT_ID in .env for Google Sign-In.")
    if GOOGLE_OAUTH_CLIENT_SECRET:
        params = urlencode(
            {
                "client_id": GOOGLE_OAUTH_CLIENT_ID,
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "access_type": "offline",
                "prompt": "select_account",
            }
        )
    else:
        params = urlencode(
            {
                "client_id": GOOGLE_OAUTH_CLIENT_ID,
                "redirect_uri": redirect_uri,
                "response_type": "id_token",
                "scope": "openid email profile",
                "nonce": "cureai2026",
                "prompt": "select_account",
            }
        )
    return f"https://accounts.google.com/o/oauth2/v2/auth?{params}"


def exchange_google_code_for_firebase(code: str, redirect_uri: str = "http://localhost:8501") -> dict[str, Any]:
    """Exchange Google OAuth authorization code for an ID token, then sign in to Firebase."""
    if not GOOGLE_OAUTH_CLIENT_ID or not GOOGLE_OAUTH_CLIENT_SECRET:
        raise ValueError("Missing GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET in .env.")
    tok_resp = requests.post(
        "https://oauth2.googleapis.com/token",
        data={
            "code": code,
            "client_id": GOOGLE_OAUTH_CLIENT_ID,
            "client_secret": GOOGLE_OAUTH_CLIENT_SECRET,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        },
        timeout=15,
    )
    tok_data = tok_resp.json()
    if not tok_resp.ok or "id_token" not in tok_data:
        raise ValueError(f"Google OAuth Error: {tok_data.get('error_description', 'Token exchange failed')}")
    return firebase_google_signin(tok_data["id_token"])


def firebase_verify_phone_otp(session_info: str, otp_code: str) -> dict[str, Any]:
    """Verify SMS OTP code and sign in via Firebase Phone Auth REST API."""
    api_key = _require_firebase_key()
    url = f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber?key={api_key}"
    resp = requests.post(
        url,
        json={"sessionInfo": session_info, "code": otp_code.strip()},
        timeout=15,
    )
    data = resp.json()
    if not resp.ok:
        msg = data.get("error", {}).get("message", "OTP verification failed")
        raise ValueError(f"Firebase Phone Error: {msg}")
    return {
        "uid": data["localId"],
        "phone": data.get("phoneNumber", ""),
        "id_token": data["idToken"],
        "refresh_token": data.get("refreshToken", ""),
        "provider": "phone",
    }


def firebase_google_signin(google_id_token: str) -> dict[str, Any]:
    """Exchange a Google OAuth ID token for a Firebase Auth session."""
    api_key = _require_firebase_key()
    url = f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key={api_key}"
    resp = requests.post(
        url,
        json={
            "postBody": f"id_token={google_id_token.strip()}&providerId=google.com",
            "requestUri": "http://localhost:8501",
            "returnIdpCredential": True,
            "returnSecureToken": True,
        },
        timeout=15,
    )
    data = resp.json()
    if not resp.ok:
        msg = data.get("error", {}).get("message", "Google Sign-In failed")
        raise ValueError(f"Firebase Google Auth Error: {msg}")
    return {
        "uid": data["localId"],
        "email": data.get("email", data.get("displayName", "Google User")),
        "id_token": data["idToken"],
        "refresh_token": data.get("refreshToken", ""),
        "provider": "google",
    }


def generate_conversation_title(first_message: str, language: str = "English") -> str:
    """Generate a concise 3-5 word AI title for a conversation from the user's first message."""
    try:
        llm = get_flash_llm(temperature=0.2)
        msg = llm.invoke(
            [
                SystemMessage(
                    content=(
                        f"Summarize the user's health question into a short 3-5 word conversation title in {language}. "
                        "Output ONLY the title, no quotes or punctuation."
                    )
                ),
                HumanMessage(content=first_message[:300]),
            ]
        )
        title = _extract_text(msg.content).strip(" \"'.,")
        return title[:48] if title else first_message[:36]
    except Exception:
        return first_message[:36].strip() or "Health Chat"


def firestore_save_conversation(
    uid: str,
    id_token: str,
    conv_id: str,
    title: str,
    messages: list[dict[str, Any]],
) -> None:
    """Upsert a full named conversation under users/{uid}/conversations/{conv_id}."""
    if not FIREBASE_PROJECT_ID or not id_token or not conv_id:
        return
    serializable_msgs: list[dict[str, Any]] = []
    for m in messages:
        clean = {k: v for k, v in m.items() if k != "telemetry"}
        serializable_msgs.append(clean)

    url = (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}/conversations/{conv_id}"
    )
    body = {
        "fields": {
            "title": {"stringValue": title},
            "messages_json": {"stringValue": json.dumps(serializable_msgs)[:90000]},
            "updated_at": {"timestampValue": datetime.now(timezone.utc).isoformat()},
        }
    }
    requests.patch(url, headers={"Authorization": f"Bearer {id_token}"}, json=body, timeout=10)


def firestore_load_conversations(uid: str, id_token: str) -> dict[str, dict[str, Any]]:
    """Load all saved named conversations for a signed-in user from Cloud Firestore."""
    if not FIREBASE_PROJECT_ID or not id_token:
        return {}
    url = (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}/conversations"
    )
    resp = requests.get(url, headers={"Authorization": f"Bearer {id_token}"}, timeout=10)
    if not resp.ok:
        return {}
    docs = resp.json().get("documents", [])
    loaded: dict[str, dict[str, Any]] = {}
    for doc in docs:
        conv_id = doc.get("name", "").split("/")[-1]
        fields = doc.get("fields", {})
        title = fields.get("title", {}).get("stringValue", "Health Chat")
        raw_msgs = fields.get("messages_json", {}).get("stringValue", "[]")
        try:
            msgs = json.loads(raw_msgs)
        except Exception:
            msgs = []
        if conv_id and msgs:
            loaded[conv_id] = {"title": title, "messages": msgs}
    return loaded


def firestore_save_reminders(uid: str, id_token: str, reminders: list[dict[str, Any]]) -> None:
    """Persist the user's Clock-style reminders list to Cloud Firestore."""
    if not FIREBASE_PROJECT_ID or not id_token:
        return
    url = (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}"
    )
    body = {
        "fields": {
            "reminders_json": {"stringValue": json.dumps(reminders)[:60000]},
            "updated_at": {"timestampValue": datetime.now(timezone.utc).isoformat()},
        }
    }
    requests.patch(url, headers={"Authorization": f"Bearer {id_token}"}, json=body, timeout=10)


def firestore_load_reminders(uid: str, id_token: str) -> list[dict[str, Any]]:
    """Load the user's saved Clock-style reminders from Cloud Firestore."""
    if not FIREBASE_PROJECT_ID or not id_token:
        return []
    url = (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}"
    )
    resp = requests.get(url, headers={"Authorization": f"Bearer {id_token}"}, timeout=10)
    if not resp.ok:
        return []
    raw = resp.json().get("fields", {}).get("reminders_json", {}).get("stringValue", "[]")
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def firestore_save_profile(uid: str, id_token: str, profile: dict[str, Any]) -> None:
    """Save user's health profile (allergies, vitals, medications) to Cloud Firestore."""
    if not FIREBASE_PROJECT_ID or not id_token:
        return
    url = (
        f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}"
        f"/databases/(default)/documents/users/{uid}"
    )
    body = {
        "fields": {
            "profile_json": {"stringValue": json.dumps(profile)},
            "updated_at": {"timestampValue": datetime.now(timezone.utc).isoformat()},
        }
    }
    requests.patch(url, headers={"Authorization": f"Bearer {id_token}"}, json=body, timeout=10)
