# CureAI — Multimodal AI Healthcare & Clinical Co-Pilot

**Techfest IIT Bombay 2026–27 | SparkX National AI Challenge**  
**Category:** Senior (Grades 9–12) | **Track:** Generative AI | **Theme:** S2 — *HealGen: Accessible Healthcare & Diagnostics*

---

## 1. Alignment with SparkX 2026–27 Requirements

| SparkX Criterion | How CureAI Satisfies It |
| :--- | :--- |
| **Theme S2 (HealGen)** | Plain-language PDF/image lab report summaries with color-coded biomarkers, empathetic symptom triage & health-education chat, drug-interaction safety checks, and a 6-part patient action plan (*what to do, what to avoid, medicines/items, timing, precautions, when to consult a doctor*). |
| **Strong Building & Coding (25%)** | Clean 4-module Python 3.10+ architecture (`config.py`, `utils.py`, `services.py`, `app.py`) using Pydantic v2 structured schemas (`LabReportExtraction`, `TriageSynthesis`, `TelemetryMeta`), `@st.cache_resource`, and `.env` / Streamlit Secrets support. |
| **Smart AI Features (25%)** | Hybrid Edge + Cloud AI: Local Hugging Face (`typeform/distilbert-base-uncased-mnli`) zero-shot classification + FAISS clinical guideline retrieval + Gemini (`gemini-3.5-flash-lite`) via LangChain + multimodal PDF (`pypdf`) / image (`Pillow`) parsing + `gTTS` multilingual speech output. |
| **Creativity & Real-World Impact (20%)** | Full 5-language experience (**English, Hindi, Bengali, Tamil, Telugu**) across UI, AI-generated medical explanations, and `gTTS` text-to-speech playback, plus Firebase Auth (Google OAuth, Email/Password with password reset, Phone OTP), Cloud Firestore history sync, and medication reminders. |
| **Safety & Responsible AI (15%)** | Deterministic pre-LLM PII/PHI shield (`run_ethical_guardrail()`), crisis fail-safes with emergency helplines, explicit non-diagnostic AI disclaimers, and zero-bias clinical prompts. |
| **Show & Tell / Live-Only Policy (15%)** | Zero hardcoded or mock AI responses — every clinical summary, triage card, and report analysis executes live with visible telemetry metadata and a one-click **Load Demo Patient Profile** option for judging. |

---

## 2. System Architecture

```mermaid
flowchart LR
    UI["Streamlit Chat & Clinical UI (app.py)"] --> Guard["PII & Crisis Guardrail (config.py / services.py)"]
    Guard --> Edge["Local HF Edge Classifier (DistilBERT-MNLI)"]
    Guard --> RAG["FAISS Vector Store (Clinical Guidelines)"]
    Guard --> Cloud["Gemini via LangChain (Triage, Co-Pilot, Lab Parser)"]
    Edge --> Cloud
    RAG --> Cloud
    Cloud --> Schema["Pydantic v2 Validation & 6-Part Action Plan (utils.py)"]
    Schema --> Audio["gTTS Multilingual Voice Summary"]
    Schema --> UI
    UI <--> FB["Firebase Auth & Cloud Firestore Sync"]
```

---

## 3. Repository Structure

```text
Cureai/
├── app.py              # Unified Streamlit UI, multilingual switcher, gTTS audio, PDF/image upload, Firebase Auth UI
├── services.py         # Hybrid HF + FAISS + Gemini pipelines, lab report parser, drug checker, Firebase & Firestore REST APIs
├── utils.py            # Pydantic v2 schemas (LabReportExtraction, TriageSynthesis, etc.) and 5-language UI_TEXT dictionary
├── config.py           # Environment/Secrets loader (.env + st.secrets), emergency helplines, and model configuration
├── requirements.txt    # Python dependencies (Streamlit, LangChain, Transformers, Torch, FAISS, pypdf, gTTS, fpdf2, ics)
├── Dockerfile          # Containerized deployment setup
└── .env.example        # Template for GOOGLE_API_KEY and optional Firebase/Google OAuth credentials
```

---

## 4. Bill of Materials (BOM) — Budget Compliance (≤ ₹5,000 INR)

| Item | Purpose | Cost (INR) |
| :--- | :--- | :--- |
| Python 3.10+, Streamlit, LangChain, PyTorch, FAISS, pypdf, gTTS | Open-source web app, PDF parsing, RAG, and TTS stack | ₹0 |
| Hugging Face (`typeform/distilbert-base-uncased-mnli`) | Local CPU zero-shot clinical intent/urgency classification | ₹0 |
| Firebase Auth & Cloud Firestore (Spark Free Plan) | User authentication & encrypted chat/reminder sync | ₹0 |
| Google Gemini Developer API (Free Tier / Pay-as-you-go) | Multimodal lab report vision, triage, and multilingual synthesis | ₹0 – ₹500 |
| **Total Prototype Cost** | **Well within the ₹5,000 INR SparkX limit** | **≤ ₹500** |

---

## 5. Quick-Start & Live Demo Setup

```powershell
cd c:\Ojas\Cureai
pip install -r requirements.txt
Copy-Item .env.example .env
# Add GOOGLE_API_KEY (and optional FIREBASE_* / GOOGLE_OAUTH_CLIENT_ID) in .env
streamlit run app.py
```

### Judging Walkthrough
1. Select any supported language (**English, Hindi, Bengali, Tamil, Telugu**) from the top selector.
2. Click **Load Demo Patient Profile** in the sidebar to populate sample clinical context.
3. Ask a symptom question to view the **6-part patient action plan** (*what to do, what to avoid, medicines, timing, precautions, when to consult a doctor*) and play the **gTTS** audio summary in the chosen language.
4. Upload a multi-page PDF or image lab report to inspect extracted biomarkers, status flags, and the 6-part report action plan.
