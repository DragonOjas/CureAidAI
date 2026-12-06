# CureAI — Multimodal AI Healthcare & Clinical Co-Pilot

**Techfest IIT Bombay 2026–27 | SparkX National AI Challenge**  
**Category:** Senior (Grades 9–12) | **Track:** Generative AI | **Theme:** S2 — *HealGen: Accessible Healthcare & Diagnostics*

---

## 1. Alignment with SparkX 2026–27 Requirements

| SparkX Criterion | How CureAI Satisfies It |
| :--- | :--- |
| **Theme S2 (HealGen)** | Plain-language lab & discharge summaries, empathetic health-education chatbot, visual skin/wound & pill analysis, bilingual (EN + HI) care guidance, and structured SOAP/PDF clinical handovers. |
| **Strong Building & Coding (25%)** | Modular 13-file Python 3.10+ codebase (`config.py`, `schemas.py`, `utils/`, `services/`, `app.py`) with strict Pydantic v2 schemas and `@st.cache_resource`. |
| **Smart AI Features (25%)** | Hybrid Edge + Cloud ML: Local Hugging Face (`facebook/bart-large-mnli`, `j-hartmann/emotion-english-distilroberta-base`) + FAISS ICMR/WHO RAG + Gemini Flash/Pro + LangChain `@tool` Agent. |
| **Creativity & Real-World Impact (20%)** | 17 cohesive clinical workflows including handwritten Rx digitization, drug-allergy safety checks, longitudinal biomarker charts, and `.ics` calendar export. |
| **Safety & Responsible AI (15%)** | Deterministic pre-LLM `run_ethical_guardrail()` masks PII/PHI (Aadhaar, SSN, email, phone), triggers crisis fail-safes (`14416` / `112`), blocks prompt injections, and enforces zero-bias clinical prompts. |
| **Show & Tell / Live-Only Policy (15%)** | Zero hardcoded AI outputs, Judge-Visible Telemetry pill badges on every AI card, and one-click **"🚀 Load Demo Patient Profile"** for instant live testing. |

---

## 2. System Architecture

```mermaid
flowchart LR
    UI["Streamlit Clinical UI (app.py)"] --> Guard["Ethical & Privacy Guardrail (config.py)"]
    Guard --> Edge["Local HF Edge Models (BART-MNLI & DistilRoBERTa)"]
    Guard --> RAG["FAISS Vector Store (ICMR & WHO Guidelines)"]
    Guard --> Cloud["Gemini Flash / Pro via LangChain"]
    Edge --> Cloud
    RAG --> Cloud
    Cloud --> Tools["@tool Care Agent (.ics) & fpdf2 PDF Handover"]
    Tools --> UI
```

---

## 3. Bill of Materials (BOM) — Budget Compliance (≤ ₹5,000 INR)

| Item | Purpose | Cost (INR) |
| :--- | :--- | :--- |
| Python 3.10+, Streamlit, LangChain, PyTorch, FAISS | Open-source application & RAG framework | ₹0 |
| Hugging Face Models (`bart-large-mnli`, `distilroberta-base`) | Local CPU edge classification | ₹0 |
| Google Gemini Developer API (Free Tier / Pay-as-you-go) | Multimodal vision, audio, and clinical synthesis | ₹0 – ₹500 |
| **Total Prototype Cost** | **Well within ₹5,000 INR SparkX limit** | **≤ ₹500** |

---

## 4. Quick-Start & Live Demo Setup

```powershell
cd c:\Ojas\Cureai
pip install -r requirements.txt
Copy-Item .env.example .env
# Add your GOOGLE_API_KEY in .env
streamlit run app.py
```

1. Open the sidebar and click **"🚀 Load Demo Patient Profile"**.
2. Test **Tab 1** with both the *Routine* and *Red-Flag Emergency* presets to see local HF classification + FAISS guideline citations live.
3. Explore **Tabs 2–6** for multimodal lab/wound/pill/Rx vision, voice-to-SOAP, bilingual Hindi instructions, `.ics` agent scheduling, PDF handover export, and the continuous Q&A co-pilot.
