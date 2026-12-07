"""CureAI — Multimodal AI Healthcare Co-Pilot (Dashboard & Auto-Routed Chat UI)."""

from __future__ import annotations

import copy
from datetime import datetime, time as dt_time
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import uuid
from typing import Any

import pandas as pd
import streamlit as st
import streamlit.components.v1 as components

from config import (
    APP_NAME,
    EMERGENCY_HELPLINES,
    FIREBASE_API_KEY,
    FIREBASE_APP_ID,
    FIREBASE_PROJECT_ID,
    GOOGLE_OAUTH_CLIENT_ID,
    render_telemetry_and_disclaimer,
)
from services import (
    ask_health_copilot,
    check_drug_interactions,
    create_copilot_memory,
    detect_clinical_intent,
    exchange_google_code_for_firebase,
    firebase_email_auth,
    firebase_google_signin,
    firebase_send_password_reset,
    firebase_send_phone_otp,
    firebase_verify_phone_otp,
    firestore_load_conversations,
    firestore_load_reminders,
    firestore_save_conversation,
    firestore_save_profile,
    firestore_save_reminders,
    generate_conversation_title,
    get_google_oauth_url,
    parse_lab_report,
    run_care_scheduler_agent,
    run_hybrid_triage,
    text_to_speech_gtts,
    transcribe_audio_to_text,
    transcribe_voice_to_soap,
)
from utils import (
    QUICK_PROMPT_CARDS_BY_LANG,
    SUPPORTED_LANGUAGES,
    UI_TEXT,
)

# ---------------------------------------------------------------------------
# Page Config & Session State
# ---------------------------------------------------------------------------
st.set_page_config(
    page_title="CureAI | AI Healthcare Co-Pilot",
    page_icon="🩺",
    layout="wide",
    initial_sidebar_state="expanded",
)


def _init_state() -> None:
    defaults: dict[str, Any] = {
        "patient_profile": None,
        "appearance": "Light",
        "language": "English",
        "copilot_memory": create_copilot_memory(),
        "chat_messages": [],
        "current_conv_id": str(uuid.uuid4())[:12],
        "current_conv_title": "",
        "saved_conversations": {},
        "show_sos": False,
        "pending_prompt": "",
        "pending_job": None,
        "auth_user": None,
        "auth_is_signup": False,
        "phone_session_info": "",
        "show_settings": False,
        "clock_reminders": [],
    }
    for key, val in defaults.items():
        if key not in st.session_state:
            st.session_state[key] = val


_init_state()

# Convert OAuth #id_token=... URL fragment into ?id_token=... query param if present
components.html(
    """
    <script>
    if (window.parent.location.hash && window.parent.location.hash.includes('id_token=')) {
        const q = window.parent.location.hash.replace('#', '?');
        window.parent.location.replace(window.parent.location.origin + window.parent.location.pathname + q);
    }
    </script>
    """,
    height=0,
)

def _on_user_signed_in(user: dict[str, Any]) -> None:
    st.session_state.auth_user = user
    try:
        st.session_state.saved_conversations = firestore_load_conversations(user["uid"], user["id_token"])
        saved_rem = firestore_load_reminders(user["uid"], user["id_token"])
        if saved_rem:
            st.session_state.clock_reminders = saved_rem
    except Exception:
        st.session_state.saved_conversations = {}


def _sync_reminders_to_cloud() -> None:
    user = st.session_state.get("auth_user")
    if user:
        try:
            firestore_save_reminders(user["uid"], user["id_token"], st.session_state.clock_reminders)
        except Exception:
            pass


def _summarize_payload_for_memory(payload: dict[str, Any]) -> str:
    """Serialize an assistant payload into concise text for THIS conversation's memory."""
    kind = payload.get("kind", "text")
    if kind == "lab":
        ext = payload.get("extraction", {})
        bms = ext.get("biomarkers", [])
        bm_lines = [
            f"{b.get('test_name')}: {b.get('value')} {b.get('unit')} (Ref: {b.get('reference_range')}, Status: {b.get('status')})"
            for b in bms
        ]
        return (
            f"[Uploaded Lab Report: {ext.get('lab_name', 'Lab')} ({ext.get('report_date', '')})]\n"
            f"Detailed Summary: {ext.get('overall_summary', '')}\n"
            f"Biomarkers:\n" + "\n".join(bm_lines)
        )
    if kind == "triage":
        tr = payload.get("triage", {})
        return f"[Triage: {tr.get('urgency_level', '')}] {tr.get('clinical_reasoning', '')}"
    if kind == "drug_safety":
        rep = payload.get("report", {})
        return f"[Drug Check: {rep.get('overall_risk', '')}] " + "; ".join(rep.get("counseling_points", []))
    if kind == "soap":
        sp = payload.get("soap", {})
        return f"[SOAP Assessment] {sp.get('assessment', '')} Plan: {sp.get('plan', '')}"
    if kind == "scheduler":
        sc = payload.get("schedule", {})
        return f"[Care Schedule] {sc.get('agent_summary', '')}"
    return str(payload.get("content", ""))


def _sync_memory_from_messages(messages: list[dict[str, Any]]) -> Any:
    """Rebuild ConversationBufferMemory strictly from a single conversation's messages."""
    mem = create_copilot_memory()
    pending_u = ""
    for msg in messages:
        if msg.get("role") == "user":
            pending_u = str(msg.get("content", ""))
        elif msg.get("role") == "assistant":
            out_txt = _summarize_payload_for_memory(msg)
            mem.save_context({"input": pending_u or "Uploaded medical report / query"}, {"output": out_txt})
            pending_u = ""
    return mem


def _reset_new_chat() -> None:
    st.session_state.chat_messages = []
    st.session_state.pending_job = None
    st.session_state.current_conv_id = str(uuid.uuid4())[:12]
    st.session_state.current_conv_title = ""
    st.session_state.copilot_memory = create_copilot_memory()


def _persist_active_conversation() -> None:
    user = st.session_state.get("auth_user")
    if not user or not st.session_state.chat_messages:
        return
    cid = st.session_state.current_conv_id
    title = st.session_state.current_conv_title or "Health Chat"
    st.session_state.saved_conversations[cid] = {
        "title": title,
        "messages": list(st.session_state.chat_messages),
    }
    try:
        firestore_save_conversation(user["uid"], user["id_token"], cid, title, st.session_state.chat_messages)
    except Exception:
        pass


def _get_app_base_url() -> str:
    """Return the active app origin (works on both localhost and Streamlit Cloud)."""
    try:
        headers = st.context.headers
        origin = headers.get("Origin")
        if origin:
            return str(origin).rstrip("/")
        host = headers.get("Host")
        if host:
            proto = headers.get("X-Forwarded-Proto") or (
                "http" if "localhost" in host or "127.0.0.1" in host else "https"
            )
            return f"{proto}://{host}".rstrip("/")
    except Exception:
        pass
    return "http://localhost:8501"


# Handle Firebase Google Popup callback params
if "fb_token" in st.query_params and st.session_state.auth_user is None:
    _on_user_signed_in(
        {
            "uid": str(st.query_params.get("fb_uid", "")),
            "email": str(st.query_params.get("fb_email", "Google User")),
            "id_token": str(st.query_params.get("fb_token", "")),
            "provider": "google",
        }
    )
    st.query_params.clear()
    st.toast("Signed in with Google!", icon="✅")
elif "id_token" in st.query_params and st.session_state.auth_user is None:
    try:
        tok = str(st.query_params["id_token"])
        _on_user_signed_in(firebase_google_signin(tok))
        st.query_params.clear()
        st.toast("Signed in with Google!", icon="✅")
    except Exception as exc:
        st.query_params.clear()
        st.error(f"Google Sign-In Error: {exc}")
elif "code" in st.query_params and st.session_state.auth_user is None:
    try:
        oauth_code = str(st.query_params["code"])
        _on_user_signed_in(
            exchange_google_code_for_firebase(oauth_code, redirect_uri=_get_app_base_url())
        )
        st.query_params.clear()
        st.toast("Signed in with Google!", icon="✅")
    except Exception as exc:
        st.query_params.clear()
        st.error(f"Google Sign-In Error: {exc}")


@st.cache_resource
def _start_google_auth_server() -> int:
    """Serve Firebase Google Sign-In on a real localhost origin (avoids about:srcdoc null-origin errors)."""
    port = 8502
    html_body = f"""<!DOCTYPE html>
<html>
<head><title>CureAI - Google Sign-In</title>
<style>
body {{ font-family: 'Inter', sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; background:#F8FAFC; color:#0F172A; }}
.box {{ background:#fff; padding:2rem; border-radius:16px; box-shadow:0 6px 20px rgba(0,0,0,0.08); text-align:center; max-width:360px; }}
.err {{ color:#DC2626; font-size:13px; margin-top:12px; }}
button {{ margin-top:12px; padding:10px 18px; border-radius:999px; border:1px solid #E2E8F0; background:#2563EB; color:#fff; font-weight:600; cursor:pointer; }}
</style>
</head>
<body>
<div class="box">
  <h3>CureAI Google Sign-In</h3>
  <p id="status">Click below to choose your Google account.</p>
  <button id="retry">Continue with Google</button>
  <div id="err" class="err"></div>
</div>
<script type="module">
import {{ initializeApp }} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {{ getAuth, signInWithPopup, GoogleAuthProvider }} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
const app = initializeApp({{
    apiKey: "{FIREBASE_API_KEY}",
    authDomain: "{FIREBASE_PROJECT_ID}.firebaseapp.com",
    projectId: "{FIREBASE_PROJECT_ID}",
    appId: "{FIREBASE_APP_ID}"
}});
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
async function runSignIn() {{
    document.getElementById("err").textContent = "";
    try {{
        const res = await signInWithPopup(auth, provider);
        const token = await res.user.getIdToken();
        const params = new URLSearchParams({{
            fb_uid: res.user.uid,
            fb_email: res.user.email || "Google User",
            fb_token: token
        }});
        window.location.href = "http://localhost:8501/?" + params.toString();
    }} catch (e) {{
        document.getElementById("err").textContent = e.message || "Google Sign-In failed";
        document.getElementById("retry").style.display = "inline-block";
    }}
}}
document.getElementById("retry").addEventListener("click", runSignIn);
</script>
</body>
</html>""".encode("utf-8")

    class _Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(html_body)

        def log_message(self, format: str, *args: Any) -> None:
            return

    server = HTTPServer(("127.0.0.1", port), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return port


@st.dialog("🛡️ Sign in to CureAI")
def _open_auth_dialog() -> None:
    st.caption("Sync your medical chat history and medication reminders securely across devices.")

    base_url = _get_app_base_url()
    if GOOGLE_OAUTH_CLIENT_ID:
        oauth_url = get_google_oauth_url(redirect_uri=base_url)
        st.link_button("🔵  Continue with Google", oauth_url, use_container_width=True)
    elif FIREBASE_API_KEY and FIREBASE_PROJECT_ID and ("localhost" in base_url or "127.0.0.1" in base_url):
        auth_port = _start_google_auth_server()
        st.link_button("🔵  Continue with Google", f"http://localhost:{auth_port}", use_container_width=True)
    elif FIREBASE_API_KEY and FIREBASE_PROJECT_ID:
        st.info("Add `GOOGLE_OAUTH_CLIENT_ID` in Streamlit Secrets to enable Google Sign-In on hosted deployments.")
    else:
        st.info("Add `GOOGLE_OAUTH_CLIENT_ID` (or `FIREBASE_API_KEY` and `FIREBASE_PROJECT_ID`) in `.env` / Secrets to enable Google Sign-In.")

    st.markdown(
        "<div style='display:flex;align-items:center;gap:10px;margin:0.75rem 0;color:#94A3B8;font-size:0.74rem;font-weight:600;'>"
        "<div style='flex:1;height:1px;background:#E2E8F0;'></div>OR CONTINUE WITH"
        "<div style='flex:1;height:1px;background:#E2E8F0;'></div></div>",
        unsafe_allow_html=True,
    )

    t_email, t_phone = st.tabs(["Email & Password", "Phone OTP"])

    with t_email:
        email_in = st.text_input("Email Address", placeholder="✉️ you@example.com", key="auth_email")
        pass_in = st.text_input("Password", type="password", placeholder="🔒 Minimum 6 characters", key="auth_pass")
        is_signup = st.session_state.auth_is_signup
        btn_lbl = "Create Account" if is_signup else "Sign In"
        if st.button(btn_lbl, type="primary", use_container_width=True, key="btn_email_submit"):
            try:
                user = firebase_email_auth(email_in, pass_in, is_signup=is_signup)
                _on_user_signed_in(user)
                st.success(f"Welcome, {user['email']}!")
                st.rerun()
            except Exception as exc:
                st.error(str(exc))

        toggle_lbl = (
            "Already have an account? Sign in"
            if is_signup
            else "New to CureAI? Create an account"
        )
        if not is_signup:
            col_tog, col_rst = st.columns([1.4, 1])
            with col_tog:
                if st.button(toggle_lbl, use_container_width=True, key="btn_toggle_signup"):
                    st.session_state.auth_is_signup = not is_signup
                    st.rerun()
            with col_rst:
                if st.button("Forgot Password?", use_container_width=True, key="btn_forgot_pass"):
                    try:
                        firebase_send_password_reset(email_in)
                        st.success("Password reset link sent to your email! Check your inbox/spam.")
                    except Exception as exc:
                        st.error(str(exc))
        else:
            if st.button(toggle_lbl, use_container_width=True, key="btn_toggle_signup"):
                st.session_state.auth_is_signup = not is_signup
                st.rerun()

    with t_phone:
        phone_in = st.text_input("Phone Number", placeholder="📱 +919876543210", key="auth_phone")
        if st.button("Send OTP", use_container_width=True, key="btn_send_otp"):
            try:
                sess = firebase_send_phone_otp(phone_in)
                st.session_state.phone_session_info = sess
                st.success("OTP sent! Enter the 6-digit code below.")
            except Exception as exc:
                st.error(str(exc))

        otp_in = st.text_input("6-Digit OTP Code", placeholder="123456", key="auth_otp")
        if st.button("Verify & Sign In", type="primary", use_container_width=True, key="btn_verify_otp"):
            try:
                user = firebase_verify_phone_otp(st.session_state.phone_session_info, otp_in)
                _on_user_signed_in(user)
                st.success(f"Welcome, {user['phone']}!")
                st.rerun()
            except Exception as exc:
                st.error(str(exc))


@st.dialog("⏰ CureAI Clock Reminders")
def _open_reminders_dialog() -> None:
    st.caption("Set daily, weekday, or specific-date reminders. CureAI will chime and alert you at the exact time.")
    rem_title = st.text_input("Reminder Name", placeholder="e.g. Take Metformin 500mg", key="rem_title_in")
    rem_task = st.text_input("What to do", placeholder="e.g. After breakfast with a full glass of water", key="rem_task_in")

    c_time, c_mode = st.columns([1, 1.3])
    with c_time:
        rem_time = st.time_input("Time", value=dt_time(8, 0), step=60, key="rem_time_in")
    with c_mode:
        rem_mode = st.selectbox("Repeat", ["Every day", "Select days", "Specific date"], key="rem_mode_in")

    days_selected: list[str] = []
    specific_date_str = ""
    if rem_mode == "Select days":
        days_selected = st.multiselect(
            "Select Days",
            ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
            default=["Mon", "Wed", "Fri"],
            key="rem_days_in",
        )
    elif rem_mode == "Specific date":
        rem_date = st.date_input("Select Date", value=datetime.now().date(), key="rem_date_in")
        specific_date_str = rem_date.isoformat()

    if st.button("⏰ Set Reminder", type="primary", use_container_width=True, key="btn_set_rem"):
        if not rem_title.strip():
            st.warning("Please enter a reminder name.")
        elif rem_mode == "Select days" and not days_selected:
            st.warning("Please select at least one day.")
        else:
            new_rem = {
                "id": str(uuid.uuid4())[:8],
                "title": rem_title.strip(),
                "task": rem_task.strip() or "Scheduled health task",
                "time_str": rem_time.strftime("%H:%M"),
                "mode": rem_mode,
                "days": days_selected,
                "date": specific_date_str,
                "enabled": True,
            }
            st.session_state.clock_reminders.append(new_rem)
            _sync_reminders_to_cloud()
            st.toast(f"Alarm set for {new_rem['time_str']} — {new_rem['title']}", icon="⏰")
            st.rerun()

    if st.session_state.clock_reminders:
        st.divider()
        st.markdown("**Active Reminders**")
        for idx, rem in enumerate(st.session_state.clock_reminders):
            sched_desc = (
                "Every day"
                if rem["mode"] == "Every day"
                else (", ".join(rem["days"]) if rem["mode"] == "Select days" else rem["date"])
            )
            col_info, col_tog, col_del = st.columns([3.2, 0.9, 0.7], vertical_alignment="center")
            with col_info:
                st.markdown(f"**{rem['time_str']}** • {rem['title']}  \n_{sched_desc} — {rem['task']}_")
            with col_tog:
                new_en = st.toggle("On", value=rem.get("enabled", True), key=f"rem_en_{rem['id']}", label_visibility="collapsed")
                if new_en != rem.get("enabled", True):
                    st.session_state.clock_reminders[idx]["enabled"] = new_en
                    _sync_reminders_to_cloud()
            with col_del:
                if st.button("🗑️", key=f"rem_del_{rem['id']}"):
                    st.session_state.clock_reminders.pop(idx)
                    _sync_reminders_to_cloud()
                    st.rerun()


lang = st.session_state.language
t = UI_TEXT.get(lang, UI_TEXT["English"])

# ---------------------------------------------------------------------------
# Reference-Matched Clinical CSS
# ---------------------------------------------------------------------------
is_dark = st.session_state.appearance == "Dark"
canvas_bg = (
    "linear-gradient(135deg, #060B19 0%, #0A1128 55%, #071923 100%)"
    if is_dark
    else "linear-gradient(135deg, #F8FAFF 0%, #F1F5FF 55%, #F0FDF9 100%)"
)
card_bg = "rgba(15, 23, 42, 0.88)" if is_dark else "#FFFFFF"
input_bg = "#0B1221" if is_dark else "#F8FAFC"
text_main = "#F8FAFC" if is_dark else "#0F172A"
text_muted = "#CBD5E1" if is_dark else "#475569"
border_col = "#1E293B" if is_dark else "#E2E8F0"
shield_bg = "rgba(6, 78, 59, 0.45)" if is_dark else "#ECFDF5"
shield_fg = "#34D399" if is_dark else "#059669"
shield_bd = "#059669" if is_dark else "#A7F3D0"
primary_btn_bg = "linear-gradient(135deg, #3B82F6 0%, #2563EB 100%)" if is_dark else "#0F172A"
primary_btn_bd = "#3B82F6" if is_dark else "#0F172A"
tip_bg = (
    "linear-gradient(135deg, rgba(6, 78, 59, 0.52) 0%, rgba(15, 23, 42, 0.92) 100%)"
    if is_dark
    else "linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%)"
)
tip_bd = "#059669" if is_dark else "#A7F3D0"
tip_title_fg = "#6EE7B7" if is_dark else "#065F46"
tip_body_fg = "#D1FAE5" if is_dark else "#047857"

_DARK_CARD_STYLES = [
    ("linear-gradient(135deg, rgba(15,23,42,0.92) 0%, rgba(30,58,138,0.45) 100%)", "rgba(59,130,246,0.38)"),
    ("linear-gradient(135deg, rgba(15,23,42,0.92) 0%, rgba(88,28,135,0.42) 100%)", "rgba(168,85,247,0.38)"),
    ("linear-gradient(135deg, rgba(15,23,42,0.92) 0%, rgba(6,78,59,0.45) 100%)", "rgba(16,185,129,0.38)"),
    ("linear-gradient(135deg, rgba(15,23,42,0.92) 0%, rgba(131,24,67,0.42) 100%)", "rgba(244,63,94,0.38)"),
]

st.markdown(
    f"""
    <style>
    header[data-testid="stHeader"] {{
        background: transparent !important;
        height: 1.5rem !important;
        min-height: 1.5rem !important;
    }}
    .stApp {{
        background: {canvas_bg};
        color: {text_main};
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }}
    .block-container {{
        max-width: 1120px;
        padding-top: 0.35rem !important;
        padding-bottom: 0.15rem !important;
    }}
    .welcome-pill {{
        display: inline-block;
        background-color: {card_bg};
        border: 1px solid {border_col};
        border-radius: 999px;
        padding: 0.22rem 0.8rem;
        font-size: 0.78rem;
        font-weight: 600;
        color: {text_main};
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05);
    }}
    .shield-pill {{
        display: inline-block;
        background-color: {shield_bg};
        color: {shield_fg};
        border: 1px solid {shield_bd};
        border-radius: 999px;
        padding: 0.3rem 0.85rem;
        font-size: 0.78rem;
        font-weight: 600;
        white-space: nowrap;
    }}
    .hero-left h1 {{
        font-size: 1.52rem;
        font-weight: 800;
        color: {text_main};
        margin: 0.15rem 0 0.15rem 0;
        line-height: 1.15;
    }}
    .hero-left p {{
        font-size: 0.85rem;
        color: {text_muted};
        max-width: 620px;
        margin: 0 0 0.35rem 0;
        line-height: 1.3;
    }}
    .section-hdr {{
        font-size: 0.9rem;
        font-weight: 700;
        color: {text_main};
        margin: 0.25rem 0 0.25rem 0;
    }}
    .qa-card {{
        border-radius: 14px;
        padding: 0.45rem 0.7rem;
        box-shadow: 0 4px 10px rgba(15, 23, 42, 0.05);
        border: 1px solid rgba(226, 232, 240, 0.7);
        min-height: 62px;
        margin-bottom: 0.1rem;
    }}
    .qa-icon {{
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 7px;
        background-color: {"rgba(30, 41, 59, 0.85)" if is_dark else "rgba(255, 255, 255, 0.85)"};
        font-size: 0.85rem;
        margin-bottom: 0.25rem;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
    }}
    .qa-card h4 {{
        margin: 0 0 0.1rem 0;
        font-size: 0.88rem;
        font-weight: 700;
        color: {text_main};
    }}
    .qa-card p {{
        margin: 0;
        font-size: 0.74rem;
        color: {text_muted};
        line-height: 1.25;
    }}
    .st-key-ask_card {{
        background-color: {card_bg} !important;
        border: 1px solid {border_col} !important;
        border-radius: 14px !important;
        padding: 0.65rem 0.9rem !important;
        box-shadow: 0 6px 16px rgba(15, 23, 42, 0.06) !important;
    }}
    div.stTextInput div[data-testid="stTextInputRootElement"],
    div.stTextInput div[data-testid="stTextInputRootElement"]:focus-within,
    div.stTextInput div[data-testid="stTextInputRootElement"] > div,
    div.stTextInput div[data-testid="stTextInputRootElement"] > div:focus-within,
    div.stTextInput div[data-baseweb="input"],
    div.stTextInput div[data-baseweb="input"]:focus-within,
    div.stTextInput div[data-baseweb="base-input"],
    div.stTextInput div[data-baseweb="base-input"]:focus-within {{
        border-radius: 999px !important;
        border: 1px solid {border_col} !important;
        background: {input_bg} !important;
        background-color: {input_bg} !important;
        box-shadow: none !important;
    }}
    div.stTextInput div[data-testid="stTextInputRootElement"]:focus-within,
    div.stTextInput div[data-baseweb="input"]:focus-within,
    div.stTextInput div[data-baseweb="base-input"]:focus-within {{
        border-color: #3B82F6 !important;
    }}
    div.stTextInput input,
    div.stTextInput input:focus {{
        border-radius: 999px !important;
        border: none !important;
        background: transparent !important;
        background-color: transparent !important;
        color: {text_main} !important;
        -webkit-text-fill-color: {text_main} !important;
        caret-color: {text_main} !important;
        padding: 0.5rem 1rem !important;
    }}
    div.stTextInput input::placeholder {{
        color: {text_muted} !important;
        -webkit-text-fill-color: {text_muted} !important;
        opacity: 0.75 !important;
    }}
    div.stTextInput [data-testid="InputInstructions"] {{
        display: none !important;
    }}
    [data-testid="stPopover"] button,
    [data-testid="stPopover"] button * {{
        border-radius: 999px !important;
        background-color: {input_bg} !important;
        color: {text_main} !important;
        font-size: 0.8rem !important;
        font-weight: 500 !important;
        white-space: nowrap !important;
    }}
    [data-testid="stPopover"] button {{
        border: 1px solid {border_col} !important;
        padding: 0.28rem 0.75rem !important;
    }}
    [data-testid="stChatMessage"] {{
        background-color: {card_bg} !important;
        border: 1px solid {border_col} !important;
        border-radius: 14px !important;
        padding: 0.85rem 1rem !important;
        margin-bottom: 0.65rem !important;
    }}
    [data-testid="stChatMessage"] p,
    [data-testid="stChatMessage"] li,
    [data-testid="stChatMessage"] strong,
    [data-testid="stChatMessage"] div {{
        color: {text_main} !important;
    }}
    div[data-testid="stAlert"],
    div[data-testid="stAlertContainer"],
    div[role="alert"] {{
        background-color: {"#1E293B" if is_dark else "#F8FAFC"} !important;
        border: 1px solid {border_col} !important;
        border-radius: 12px !important;
    }}
    div[data-testid="stAlert"] *,
    div[data-testid="stAlertContainer"] *,
    div[role="alert"] * {{
        color: {text_main} !important;
    }}
    [data-testid="stSelectbox"] > div > div {{
        background-color: {card_bg} !important;
        color: {text_main} !important;
        border: 1px solid {border_col} !important;
        border-radius: 999px !important;
    }}
    [data-testid="stSelectbox"] span {{
        color: {text_main} !important;
    }}
    [data-testid="stSidebar"] {{
        background-color: {"#0B1221" if is_dark else "#FFFFFF"} !important;
        border-right: 1px solid {border_col} !important;
    }}
    [data-testid="stSidebar"] p,
    [data-testid="stSidebar"] span,
    [data-testid="stSidebar"] label,
    [data-testid="stSidebar"] div {{
        color: {text_main} !important;
    }}
    [data-testid="stSidebar"] button[kind="primary"],
    [data-testid="stSidebar"] button[kind="primary"] * {{
        color: #FFFFFF !important;
    }}
    .tip-card {{
        background: {tip_bg};
        border: 1px solid {tip_bd};
        border-radius: 14px;
        padding: 0.55rem 0.85rem;
        margin-bottom: 0.4rem;
        box-shadow: 0 4px 10px rgba(15, 23, 42, 0.04);
    }}
    .tip-card h4 {{
        margin: 0 0 0.15rem 0;
        font-size: 0.88rem;
        font-weight: 700;
        color: {tip_title_fg};
    }}
    .tip-card p {{
        margin: 0;
        font-size: 0.75rem;
        color: {tip_body_fg};
        line-height: 1.28;
    }}
    .stats-card {{
        background-color: {card_bg};
        border: 1px solid {border_col};
        border-radius: 14px;
        padding: 0.55rem 0.85rem;
        box-shadow: 0 4px 10px rgba(15, 23, 42, 0.05);
    }}
    .stats-card h4 {{
        margin: 0 0 0.45rem 0;
        font-size: 0.88rem;
        font-weight: 700;
        color: {text_main};
    }}
    .stats-row {{
        display: flex;
        justify-content: space-between;
        text-align: center;
        gap: 0.4rem;
    }}
    .stat-ring {{
        flex: 1;
        background-color: {"#0F172A" if is_dark else "#F8FAFC"};
        border: 2px solid #93C5FD;
        border-radius: 12px;
        padding: 0.4rem 0.25rem;
    }}
    .stat-val {{
        font-size: 0.88rem;
        font-weight: 800;
        color: {text_main};
    }}
    .stat-lbl {{
        font-size: 0.7rem;
        color: {text_muted};
    }}
    .route-pill {{
        display: inline-block;
        background-color: #F0FDFA;
        color: #0F766E;
        border: 1px solid #99F6E4;
        border-radius: 999px;
        padding: 0.18rem 0.7rem;
        font-size: 0.74rem;
        font-weight: 600;
        margin-bottom: 0.5rem;
    }}
    .telemetry-badge {{
        display: inline-flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        background-color: {shield_bg};
        border: 1px solid {shield_bd};
        color: {shield_fg} !important;
        border-radius: 999px;
        padding: 0.28rem 0.85rem;
        font-size: 0.76rem;
        margin-top: 0.65rem;
    }}
    [data-testid="stChatMessage"] .telemetry-badge,
    [data-testid="stChatMessage"] .telemetry-badge * {{
        color: {shield_fg} !important;
    }}
    .card-disclaimer {{
        margin-top: 0.45rem;
        font-size: 0.76rem;
        color: {text_muted};
        border-top: 1px solid {border_col};
        padding-top: 0.4rem;
    }}
    .global-footer-disc {{
        text-align: center;
        font-size: 0.76rem;
        color: {text_muted};
        margin-top: 0.45rem;
    }}
    .stButton > button {{
        padding: 0.28rem 0.75rem !important;
        min-height: 32px !important;
    }}
    .stButton > button:not([kind="primary"]) {{
        background-color: {card_bg};
        color: {text_main};
        border: 1px solid {border_col};
        border-radius: 999px;
        font-size: 0.82rem;
    }}
    .stButton > button[kind="primary"] {{
        background: {primary_btn_bg};
        color: #FFFFFF;
        border-color: {primary_btn_bd};
        border-radius: 999px;
        font-size: 0.84rem;
        font-weight: 600;
    }}
    .stButton > button[kind="primary"]:hover {{
        background-color: #0F766E;
        border-color: #0F766E;
    }}
    @media (max-width: 768px) {{
        .block-container {{
            padding-left: 0.75rem !important;
            padding-right: 0.75rem !important;
            padding-top: 0.25rem !important;
        }}
        .hero-left h1 {{
            font-size: 1.25rem !important;
            line-height: 1.2 !important;
        }}
        .hero-left p {{
            font-size: 0.8rem !important;
            margin-bottom: 0.25rem !important;
        }}
        .st-key-ask_card {{
            padding: 0.55rem 0.65rem !important;
            border-radius: 12px !important;
        }}
        .st-key-ask_card [data-testid="stHorizontalBlock"]:first-of-type {{
            flex-wrap: nowrap !important;
            gap: 0.4rem !important;
        }}
        .st-key-ask_card [data-testid="stHorizontalBlock"]:first-of-type > [data-testid="stColumn"]:first-child {{
            flex: 1 1 auto !important;
            width: auto !important;
            min-width: 0 !important;
        }}
        .st-key-ask_card [data-testid="stHorizontalBlock"]:first-of-type > [data-testid="stColumn"]:last-child {{
            flex: 0 0 54px !important;
            width: 54px !important;
            min-width: 54px !important;
        }}
        .qa-card {{
            min-height: 0 !important;
            padding: 0.45rem 0.65rem !important;
        }}
        .stButton > button {{
            min-height: 38px !important;
        }}
        .shield-pill, .welcome-pill {{
            font-size: 0.72rem !important;
            padding: 0.22rem 0.65rem !important;
        }}
    }}
    </style>
    """,
    unsafe_allow_html=True,
)


# ---------------------------------------------------------------------------
# Sidebar (SOS, CureAI Brand, New Chat, Demo Patient, Recent History, Settings)
# ---------------------------------------------------------------------------
with st.sidebar:
    c_sos, c_brand = st.columns([1.05, 1.35])
    with c_sos:
        if st.button(t["sos_btn"], type="primary", use_container_width=True):
            st.session_state.show_sos = not st.session_state.show_sos
    with c_brand:
        st.markdown(
            f"<div style='padding-top:6px;font-weight:700;font-size:1.12rem;color:#0F766E;'>💙 {APP_NAME}</div>",
            unsafe_allow_html=True,
        )

    if st.session_state.show_sos:
        st.error(
            f"**{t['sos_title']}**\n"
            f"- {t['sos_nat']}: **{EMERGENCY_HELPLINES['National Emergency']}**\n"
            f"- {t['sos_amb']}: **{EMERGENCY_HELPLINES['Ambulance']}**\n"
            f"- {t['sos_mental']}: **{EMERGENCY_HELPLINES['Tele-MANAS Mental Health']}**"
        )

    st.divider()

    if st.button(t["new_chat"], use_container_width=True):
        _reset_new_chat()
        st.rerun()

    active_rems = [r for r in st.session_state.clock_reminders if r.get("enabled", True)]
    rem_lbl = f"{t['reminders_btn']} ({len(active_rems)})" if active_rems else t["reminders_btn"]
    if st.button(rem_lbl, use_container_width=True, key="sb_reminders_btn"):
        _open_reminders_dialog()

    profile = st.session_state.patient_profile
    if profile:
        st.success(f"**{profile['name']}** ({profile['age']}y / {profile['sex']})")
        st.error(f"**{t['allergies_lbl']}:** {', '.join(profile['allergies'])}")
        with st.expander(t["vitals_meds_exp"]):
            st.json(profile["vitals"])
            for med in profile["active_medications"]:
                st.markdown(f"- **{med['name']}** {med['dosage']} ({med['frequency']})")

    st.divider()
    st.caption(t["recent_hdr"])
    if not st.session_state.auth_user:
        st.caption(t["recent_signin"])
    elif st.session_state.saved_conversations:
        for cid, conv in list(st.session_state.saved_conversations.items())[-8:][::-1]:
            if st.button(f"💬 {conv['title']}", key=f"hist_{cid}", use_container_width=True):
                st.session_state.current_conv_id = cid
                st.session_state.current_conv_title = conv["title"]
                st.session_state.chat_messages = list(conv["messages"])
                st.session_state.copilot_memory = _sync_memory_from_messages(st.session_state.chat_messages)
                st.session_state.pending_job = None
                st.rerun()
    else:
        st.caption(t["recent_empty"])

    st.divider()
    foot_l, foot_gear = st.columns([3.0, 0.95], vertical_alignment="center")
    with foot_l:
        if st.session_state.auth_user:
            u = st.session_state.auth_user
            u_label = u.get("email") or u.get("phone") or "User"
            if st.button(f"👤 {u_label[:16]} • Out", use_container_width=True, key="sb_signout"):
                st.session_state.auth_user = None
                st.session_state.saved_conversations = {}
                _reset_new_chat()
                st.rerun()
        else:
            if st.button(t["signin_btn"], use_container_width=True, key="sb_signin_btn"):
                _open_auth_dialog()
    with foot_gear:
        if st.button("⚙️", use_container_width=True, key="sb_gear_btn"):
            st.session_state.show_settings = not st.session_state.show_settings

    if st.session_state.show_settings:
        with st.container(border=True):
            new_app = st.radio(
                t["appearance_lbl"],
                ["Light", "Dark"],
                format_func=lambda a: t["light_lbl"] if a == "Light" else t["dark_lbl"],
                horizontal=True,
                index=0 if st.session_state.appearance == "Light" else 1,
            )
            if new_app != st.session_state.appearance:
                st.session_state.appearance = new_app
                st.rerun()

            lang_keys = list(SUPPORTED_LANGUAGES.keys())
            new_lang = st.selectbox(
                t["language_lbl"],
                lang_keys,
                format_func=lambda l: SUPPORTED_LANGUAGES[l],
                index=lang_keys.index(st.session_state.language) if st.session_state.language in lang_keys else 0,
            )
            if new_lang != st.session_state.language:
                st.session_state.language = new_lang
                st.rerun()

            if not st.session_state.auth_user:
                if st.button(t["signin_btn"], type="primary", use_container_width=True, key="settings_login_btn"):
                    _open_auth_dialog()


# ---------------------------------------------------------------------------
# Top Header Row (Welcome/Back Left, Shield/Lang/Theme Right)
# ---------------------------------------------------------------------------
in_chat_mode = bool(st.session_state.chat_messages or st.session_state.pending_job)

top_l, top_shield, top_lang, top_theme = st.columns([4.2, 1.55, 1.55, 0.7], vertical_alignment="center")
with top_l:
    if in_chat_mode:
        if st.button(t["back_home"], key="top_back_btn"):
            _reset_new_chat()
            st.rerun()
    else:
        st.markdown(f"<span class='welcome-pill'>{t['welcome_badge']}</span>", unsafe_allow_html=True)
with top_shield:
    st.markdown(f"<div style='text-align:right;'><span class='shield-pill'>{t['shield_ready']}</span></div>", unsafe_allow_html=True)
with top_lang:
    lang_keys = list(SUPPORTED_LANGUAGES.keys())
    quick_lang = st.selectbox(
        "Lang",
        lang_keys,
        format_func=lambda l: SUPPORTED_LANGUAGES[l],
        index=lang_keys.index(st.session_state.language) if st.session_state.language in lang_keys else 0,
        label_visibility="collapsed",
        key="top_lang_select",
    )
    if quick_lang != st.session_state.language:
        st.session_state.language = quick_lang
        st.rerun()
with top_theme:
    theme_icon = "☀️" if is_dark else "🌙"
    if st.button(theme_icon, key="top_theme_btn", use_container_width=True):
        st.session_state.appearance = "Light" if is_dark else "Dark"
        st.rerun()


# ---------------------------------------------------------------------------
# Helper: Render Stored Assistant Payloads
# ---------------------------------------------------------------------------
def _build_tts_text(payload: dict[str, Any]) -> str:
    """Build clean spoken summary text from any assistant response payload."""
    kind = payload.get("kind", "text")
    if kind == "triage":
        tr = payload.get("triage", {})
        parts = [tr.get("clinical_summary", "")]
        for k in ("what_to_do", "what_to_avoid", "medicines_to_take", "precautions", "when_to_see_doctor"):
            parts.extend(tr.get(k, []))
        if tr.get("when_to_take_medicine"):
            parts.append(tr["when_to_take_medicine"])
        return ". ".join(p for p in parts if p)
    if kind == "lab":
        ext = payload.get("extraction", {})
        parts = [ext.get("overall_summary", "")]
        for k in ("what_to_do", "what_to_avoid", "medicines_to_take", "precautions", "when_to_see_doctor"):
            parts.extend(ext.get(k, []))
        if ext.get("when_to_take_medicine"):
            parts.append(ext["when_to_take_medicine"])
        return ". ".join(p for p in parts if p)
    if kind == "soap":
        s = payload.get("soap", {})
        return f"{s.get('subjective', '')}. {s.get('assessment', '')}. {s.get('plan', '')}"
    if kind == "drug_safety":
        rep = payload.get("report", {})
        alerts = [f"{a.get('pair_or_allergen', '')}: {a.get('risk_explanation', '')}" for a in rep.get("alerts", [])]
        return ". ".join(alerts + rep.get("counseling_points", []))
    if kind == "scheduler":
        return str(payload.get("schedule", {}).get("agent_summary", ""))
    return str(payload.get("content", ""))


def _render_assistant_payload(payload: dict[str, Any], msg_idx: int = 0) -> None:
    kind = payload.get("kind", "text")
    if kind == "triage":
        rf = payload["red_flag"]
        tr = payload["triage"]
        if rf["is_emergency"] or tr["urgency_level"] == "EMERGENCY":
            st.error(
                f"🚨 **RED-FLAG EMERGENCY**\n\n"
                f"**{t['sos_nat']}: {EMERGENCY_HELPLINES['National Emergency']}** | "
                f"**{t['sos_amb']}: {EMERGENCY_HELPLINES['Ambulance']}**"
            )
        elif tr["urgency_level"] == "URGENT":
            st.warning(f"⚠️ **URGENT**")
        st.markdown(f"**{t['triage_summary']}** {tr['clinical_summary']}")

        def _render_list_sec(heading: str, items: list[str]) -> None:
            if items:
                st.markdown(f"**{heading}**")
                for it in items:
                    st.markdown(f"- {it}")

        _render_list_sec(t["triage_actions"], tr.get("what_to_do", []))
        _render_list_sec(t["triage_avoid"], tr.get("what_to_avoid", []))
        _render_list_sec(t["triage_meds"], tr.get("medicines_to_take", []))
        if tr.get("when_to_take_medicine"):
            st.markdown(f"**{t['triage_when_med']}** {tr['when_to_take_medicine']}")
        _render_list_sec(t["triage_precautions"], tr.get("precautions", []))
        _render_list_sec(t["triage_doctor"], tr.get("when_to_see_doctor", []))

    elif kind == "lab":
        ext = payload["extraction"]
        st.markdown(f"### 📋 Detailed Report Summary — {ext['lab_name']} ({ext['report_date']})")
        st.info(ext["overall_summary"])
        bms = ext.get("biomarkers", [])
        if bms:
            total_n = len(bms)
            norm_n = sum(1 for b in bms if b.get("status") == "NORMAL")
            low_n = sum(1 for b in bms if b.get("status") == "LOW")
            high_n = sum(1 for b in bms if b.get("status") == "HIGH")
            crit_n = sum(1 for b in bms if b.get("status") == "CRITICAL")
            next_step = (
                "Consult Doctor Promptly"
                if (crit_n + high_n + low_n) > 0
                else "All Extracted Values Normal"
            )
            st.markdown(f"**{t['lab_flow_title']}**")
            components.html(
                f"""
                <div style="overflow-x:auto;padding:4px 0;background:transparent;">
                <svg width="100%" height="175" viewBox="0 0 680 175" xmlns="http://www.w3.org/2000/svg" style="max-width:680px;height:auto;font-family:Inter,sans-serif;">
                  <defs>
                    <marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                      <path d="M0,0 L0,6 L6,3 z" fill="#64748B"/>
                    </marker>
                  </defs>
                  <!-- Step 1: Uploaded Report -->
                  <rect x="10" y="60" width="125" height="52" rx="10" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.5"/>
                  <text x="72" y="83" text-anchor="middle" font-size="12" font-weight="700" fill="#1E3A8A">Lab Report</text>
                  <text x="72" y="100" text-anchor="middle" font-size="11" fill="#1D4ED8">{total_n} Key Tests</text>
                  <line x1="135" y1="86" x2="175" y2="86" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <!-- Step 2: Branches -->
                  <line x1="175" y1="24" x2="175" y2="148" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="175" y1="24" x2="215" y2="24" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <line x1="175" y1="65" x2="215" y2="65" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <line x1="175" y1="107" x2="215" y2="107" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <line x1="175" y1="148" x2="215" y2="148" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <!-- Normal -->
                  <rect x="220" y="7" width="175" height="34" rx="8" fill="#DCFCE7" stroke="#16A34A" stroke-width="1.2"/>
                  <text x="307" y="28" text-anchor="middle" font-size="12" font-weight="700" fill="#166534">NORMAL: {norm_n}</text>
                  <!-- Low -->
                  <rect x="220" y="48" width="175" height="34" rx="8" fill="#DBEAFE" stroke="#2563EB" stroke-width="1.2"/>
                  <text x="307" y="69" text-anchor="middle" font-size="12" font-weight="700" fill="#1E40AF">LOW: {low_n}</text>
                  <!-- High -->
                  <rect x="220" y="90" width="175" height="34" rx="8" fill="#FEF3C7" stroke="#D97706" stroke-width="1.2"/>
                  <text x="307" y="111" text-anchor="middle" font-size="12" font-weight="700" fill="#92400E">HIGH: {high_n}</text>
                  <!-- Critical -->
                  <rect x="220" y="131" width="175" height="34" rx="8" fill="#FEE2E2" stroke="#DC2626" stroke-width="1.2"/>
                  <text x="307" y="152" text-anchor="middle" font-size="12" font-weight="700" fill="#991B1B">CRITICAL: {crit_n}</text>
                  <!-- Merge to Next Step -->
                  <line x1="395" y1="24" x2="435" y2="24" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="395" y1="65" x2="435" y2="65" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="395" y1="107" x2="435" y2="107" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="395" y1="148" x2="435" y2="148" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="435" y1="24" x2="435" y2="148" stroke="#94A3B8" stroke-width="1.5"/>
                  <line x1="435" y1="86" x2="475" y2="86" stroke="#64748B" stroke-width="1.5" marker-end="url(#arr)"/>
                  <!-- Step 3: Action -->
                  <rect x="480" y="56" width="188" height="60" rx="10" fill="#F0FDFA" stroke="#0F766E" stroke-width="1.6"/>
                  <text x="574" y="81" text-anchor="middle" font-size="12" font-weight="700" fill="#0F766E">Recommended Action</text>
                  <text x="574" y="100" text-anchor="middle" font-size="11" font-weight="600" fill="#134E4A">{next_step}</text>
                </svg>
                </div>
                """,
                height=190,
            )

            df = pd.DataFrame(bms)

            def _status_style(val: str) -> str:
                styles = {
                    "CRITICAL": "background-color:#FEE2E2;color:#991B1B;font-weight:bold;",
                    "HIGH": "background-color:#FEF3C7;color:#92400E;font-weight:bold;",
                    "LOW": "background-color:#DBEAFE;color:#1E40AF;font-weight:bold;",
                    "NORMAL": "background-color:#DCFCE7;color:#166534;",
                }
                return styles.get(val, "")

            st.dataframe(df.style.map(_status_style, subset=["status"]), use_container_width=True)

        def _render_lab_sec(heading: str, items: list[str]) -> None:
            if items:
                st.markdown(f"**{heading}**")
                for it in items:
                    st.markdown(f"- {it}")

        _render_lab_sec(t["triage_actions"], ext.get("what_to_do", []))
        _render_lab_sec(t["triage_avoid"], ext.get("what_to_avoid", []))
        _render_lab_sec(t["triage_meds"], ext.get("medicines_to_take", []))
        if ext.get("when_to_take_medicine"):
            st.markdown(f"**{t['triage_when_med']}** {ext['when_to_take_medicine']}")
        _render_lab_sec(t["triage_precautions"], ext.get("precautions", []))
        _render_lab_sec(t["triage_doctor"], ext.get("when_to_see_doctor", []))

    elif kind == "soap":
        soap = payload["soap"]
        st.success(t["voice_ok"])
        st.markdown(f"**Subjective (S):** {soap['subjective']}")
        st.markdown(f"**Objective (O):** {soap['objective']}")
        st.markdown(f"**Assessment (A):** {soap['assessment']}")
        st.markdown(f"**Plan (P):** {soap['plan']}")
        st.info(f"**Follow-Up:** {soap['follow_up_instructions']}")

    elif kind == "drug_safety":
        rep = payload["report"]
        if rep["overall_risk"] in ("HIGH", "MODERATE"):
            st.error(f"⚠️ **{t['risk_lbl']}: {rep['overall_risk']}**")
        else:
            st.success(f"✅ **{t['risk_lbl']}: {rep['overall_risk']}**")
        for alert in rep.get("alerts", []):
            st.warning(
                f"**[{alert['severity']}] {alert['pair_or_allergen']}**\n\n"
                f"{alert['risk_explanation']}\n\n*Action:* {alert['recommended_action']}"
            )
        for pt in rep.get("counseling_points", []):
            st.markdown(f"- {pt}")

    elif kind == "scheduler":
        res = payload["schedule"]
        st.success(res["agent_summary"])
        if res.get("events"):
            st.dataframe(pd.DataFrame(res["events"]), use_container_width=True)
        if res.get("ics_content"):
            st.download_button(
                label=t["sched_dl"],
                data=res["ics_content"],
                file_name="cureai_care_schedule.ics",
                mime="text/calendar",
                key=f"dl_{payload.get('msg_id', 'ics')}",
            )

    else:
        st.markdown(payload.get("content", ""))

    # gTTS Listen Button in selected language
    tts_key = f"tts_audio_{msg_idx}_{lang}"
    if st.button(t["listen_btn"], key=f"btn_tts_{msg_idx}"):
        try:
            spoken_txt = _build_tts_text(payload)
            if spoken_txt:
                with st.spinner("🔊 ..."):
                    st.session_state[tts_key] = text_to_speech_gtts(spoken_txt, language=lang)
        except Exception as exc:
            st.error(f"TTS Error: {exc}")
    if st.session_state.get(tts_key):
        st.audio(st.session_state[tts_key], format="audio/mp3", autoplay=True)


# ---------------------------------------------------------------------------
# Search Bar Helper (Top-accessible on Landing Page, Bottom in Chat Mode)
# ---------------------------------------------------------------------------
def _submit_ask_text() -> None:
    txt = (st.session_state.get("ask_text_input") or "").strip()
    if txt:
        st.session_state.pending_prompt = txt
        st.session_state.ask_text_input = ""


def _render_search_card() -> None:
    with st.container(key="ask_card", border=True):
        st.markdown(
            f"<div style='font-weight:700;font-size:0.98rem;color:{text_main};'>{t['ask_anything_title']}</div>"
            f"<div style='font-size:0.78rem;color:{text_muted};margin-bottom:0.45rem;'>{t['ask_anything_sub']}</div>",
            unsafe_allow_html=True,
        )

        in_col, send_col = st.columns([6.5, 0.85], gap="small", vertical_alignment="center")
        with in_col:
            st.text_input(
                "Ask",
                placeholder=t["chat_placeholder"],
                label_visibility="collapsed",
                key="ask_text_input",
                on_change=_submit_ask_text,
            )
        with send_col:
            st.button("➤", type="primary", key="ask_send_btn", use_container_width=True, on_click=_submit_ask_text)

        act1, act2, act3, _ = st.columns([2.15, 1.45, 1.9, 0.9], gap="small")
        with act1:
            with st.popover(t["pill_upload"], use_container_width=True):
                lab_up = st.file_uploader(
                    t["dock_upload_lbl"],
                    type=["png", "jpg", "jpeg", "pdf"],
                    key="ask_lab_uploader",
                )
                if lab_up and st.button(t["dock_upload_btn"], type="primary", use_container_width=True, key="ask_lab_go"):
                    st.session_state["pending_file"] = lab_up
                    st.rerun()
        with act2:
            with st.popover(t["pill_voice"], use_container_width=True):
                aud_up = st.audio_input(t["dock_voice_lbl"], key="ask_audio_recorder")
                if aud_up and st.button(t["dock_voice_btn"], type="primary", use_container_width=True, key="ask_audio_go"):
                    st.session_state["pending_audio"] = aud_up
                    st.rerun()
        with act3:
            with st.popover(t["pill_sugg"], use_container_width=True):
                if st.button(t["sugg_fever"], use_container_width=True):
                    st.session_state.pending_prompt = QUICK_PROMPT_CARDS_BY_LANG.get(lang, QUICK_PROMPT_CARDS_BY_LANG["English"])[0]["prompt"]
                    st.rerun()
                if st.button(t["sugg_chest"], use_container_width=True):
                    st.session_state.pending_prompt = (
                        "Sudden crushing chest pain radiating to left arm and shortness of breath."
                        if lang == "English"
                        else "अचानक सीने में तेज दर्द जो बाएं हाथ तक जा रहा है और सांस लेने में कठिनाई।"
                    )
                    st.rerun()
                if st.button(t["sugg_allergy"], use_container_width=True):
                    st.session_state.pending_prompt = QUICK_PROMPT_CARDS_BY_LANG.get(lang, QUICK_PROMPT_CARDS_BY_LANG["English"])[2]["prompt"]
                    st.rerun()
                if st.button(t["sugg_sched"], use_container_width=True):
                    st.session_state.pending_prompt = t["sched_default"]
                    st.rerun()


# ---------------------------------------------------------------------------
# Landing Dashboard View (Hidden as soon as user enters Chat Mode)
# ---------------------------------------------------------------------------
if not in_chat_mode:
    st.markdown(
        f"""
        <div class="hero-left">
            <h1>{t['hero_title']}</h1>
            <p>{t['hero_sub']}</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    cta1, cta2, _ = st.columns([1.3, 1.35, 5.35], gap="small")
    with cta1:
        if st.button(t["start_chat_btn"], type="primary", use_container_width=True):
            st.session_state.pending_prompt = (
                "Hello CureAI, please help me review my health and symptoms."
                if lang == "English"
                else "नमस्ते CureAI, कृपया मेरे स्वास्थ्य और लक्षणों की समीक्षा करने में मदद करें।"
            )
            st.rerun()
    with cta2:
        with st.popover(t["upload_rep_btn"], use_container_width=True):
            hero_lab = st.file_uploader(t["dock_upload_lbl"], type=["png", "jpg", "jpeg", "pdf"], key="hero_lab_up")
            if hero_lab and st.button(t["dock_upload_btn"], type="primary", use_container_width=True, key="hero_lab_go"):
                st.session_state["pending_file"] = hero_lab
                st.rerun()

    bot_left, bot_right = st.columns([2.45, 1.0], gap="medium", vertical_alignment="top")
    with bot_left:
        _render_search_card()
    with bot_right:
        st.markdown(
            f"""
            <div class="tip-card">
                <h4>{t['health_tip_title']}</h4>
                <p>{t['health_tip_body']}</p>
            </div>
            """,
            unsafe_allow_html=True,
        )

    st.markdown(f"<div class='section-hdr'>{t['quick_access']}</div>", unsafe_allow_html=True)

    cards = QUICK_PROMPT_CARDS_BY_LANG.get(lang, QUICK_PROMPT_CARDS_BY_LANG["English"])
    qcols = st.columns(4, gap="medium")
    for idx, card in enumerate(cards):
        card_style = (
            f"background:{_DARK_CARD_STYLES[idx][0]};border:1px solid {_DARK_CARD_STYLES[idx][1]};"
            if is_dark
            else f"background:{card['bg']};"
        )
        with qcols[idx]:
            st.markdown(
                f"""
                <div class="qa-card" style="{card_style}">
                    <div class="qa-icon">{card['icon']}</div>
                    <h4>{card['title']}</h4>
                    <p>{card['preview']}</p>
                </div>
                """,
                unsafe_allow_html=True,
            )
            if st.button(card["cta"], key=f"qa_btn_{idx}", use_container_width=True):
                st.session_state.pending_prompt = card["prompt"]
                st.rerun()


# ---------------------------------------------------------------------------
# Dedicated Chat View (Question -> "CureAI is thinking..." -> Answer -> Search Bar)
# ---------------------------------------------------------------------------
if in_chat_mode:
    for idx_m, msg in enumerate(st.session_state.chat_messages):
        with st.chat_message(msg["role"]):
            if msg["role"] == "user":
                st.markdown(msg["content"])
            else:
                _render_assistant_payload(msg, msg_idx=idx_m)

    if st.session_state.pending_job is not None:
        job = st.session_state.pending_job
        with st.chat_message("assistant"):
            thinking_slot = st.empty()
            thinking_slot.markdown(t["thinking"])
            try:
                j_text = job.get("text", "")
                j_files = job.get("files", [])
                j_audio = job.get("audio", None)

                voice_transcript = ""
                if j_audio is not None:
                    voice_transcript, _ = transcribe_audio_to_text(
                        j_audio.getvalue(),
                        mime_type=getattr(j_audio, "type", None) or "audio/wav",
                        language=lang,
                    )

                combined_text = j_text or voice_transcript
                intent = detect_clinical_intent(combined_text, has_files=bool(j_files))
                has_prior_context = len(st.session_state.chat_messages) > 1
                if not j_files and has_prior_context and intent not in ("voice_soap", "scheduler"):
                    intent = "copilot"
                msg_id = len(st.session_state.chat_messages)

                if intent == "lab_parser" and j_files:
                    f0 = j_files[0]
                    ext, tel = parse_lab_report(
                        f0.getvalue(), f0.name, f0.type or "application/octet-stream", language=lang
                    )
                    payload: dict[str, Any] = {
                        "role": "assistant",
                        "kind": "lab",
                        "route_label": t["nav_lab"],
                        "extraction": ext.model_dump(),
                        "telemetry": tel,
                    }
                elif intent == "voice_soap" and j_audio is not None:
                    soap, tel = transcribe_voice_to_soap(
                        j_audio.getvalue(),
                        getattr(j_audio, "type", None) or "audio/wav",
                        extra_context=j_text,
                        language=lang,
                    )
                    payload = {
                        "role": "assistant",
                        "kind": "soap",
                        "route_label": t["nav_voice"],
                        "soap": soap.model_dump(),
                        "telemetry": tel,
                    }
                elif intent == "triage":
                    rf, tr, tel = run_hybrid_triage(combined_text, st.session_state.patient_profile, language=lang)
                    payload = {
                        "role": "assistant",
                        "kind": "triage",
                        "route_label": t["nav_triage"],
                        "red_flag": rf.model_dump(),
                        "triage": tr.model_dump(),
                        "telemetry": tel,
                    }
                elif intent == "drug_safety":
                    rep, tel = check_drug_interactions(combined_text, st.session_state.patient_profile, language=lang)
                    payload = {
                        "role": "assistant",
                        "kind": "drug_safety",
                        "route_label": t["nav_drug"],
                        "report": rep.model_dump(),
                        "telemetry": tel,
                    }
                elif intent == "scheduler":
                    res, tel = run_care_scheduler_agent(combined_text, st.session_state.patient_profile, language=lang)
                    payload = {
                        "role": "assistant",
                        "kind": "scheduler",
                        "route_label": t["nav_sched"],
                        "schedule": res.model_dump(),
                        "telemetry": tel,
                        "msg_id": msg_id,
                    }
                else:
                    reply, tel = ask_health_copilot(
                        combined_text,
                        st.session_state.copilot_memory,
                        st.session_state.patient_profile,
                        language=lang,
                    )
                    payload = {
                        "role": "assistant",
                        "kind": "text",
                        "route_label": t["nav_copilot"],
                        "content": reply,
                        "telemetry": tel,
                    }

                thinking_slot.empty()
                _render_assistant_payload(payload, msg_idx=len(st.session_state.chat_messages))
                if payload.get("kind") != "text":
                    last_u = ""
                    if st.session_state.chat_messages and st.session_state.chat_messages[-1].get("role") == "user":
                        last_u = str(st.session_state.chat_messages[-1].get("content", ""))
                    st.session_state.copilot_memory.save_context(
                        {"input": last_u or "Uploaded medical report / query"},
                        {"output": _summarize_payload_for_memory(payload)},
                    )
                st.session_state.chat_messages.append(payload)
                _persist_active_conversation()
            except Exception as exc:
                thinking_slot.empty()
                st.error(f"CureAI Error: {exc}")
            finally:
                st.session_state.pending_job = None


if in_chat_mode:
    _render_search_card()
    # Keep the search input focused/selected right below the answer
    components.html(
        """
        <script>
        const inputs = window.parent.document.querySelectorAll('input[type="text"]');
        if (inputs.length > 0) { inputs[inputs.length - 1].focus(); }
        </script>
        """,
        height=0,
    )

st.markdown(f"<div class='global-footer-disc'>{t['bottom_disc']}</div>", unsafe_allow_html=True)


# ---------------------------------------------------------------------------
# Queue New User Submission -> Switch to Clean Chat Page & Show "Thinking..."
# ---------------------------------------------------------------------------
user_text = ""
uploaded_files: list[Any] = []
recorded_audio: Any = None

if st.session_state.pending_prompt:
    user_text = st.session_state.pending_prompt
    st.session_state.pending_prompt = ""

if st.session_state.get("pending_file") is not None:
    uploaded_files = [st.session_state.pop("pending_file")]

if st.session_state.get("pending_audio") is not None:
    recorded_audio = st.session_state.pop("pending_audio")

if user_text or uploaded_files or recorded_audio:
    display_user_msg = user_text or ("🎙️ Voice message" if lang == "English" else "🎙️ वॉयस संदेश")
    if uploaded_files:
        fnames = ", ".join(f.name for f in uploaded_files)
        display_user_msg = f"📎 **Uploaded:** {fnames}" + (f"\n\n{user_text}" if user_text else "")

    st.session_state.chat_messages.append({"role": "user", "content": display_user_msg})
    if st.session_state.get("auth_user"):
        if not st.session_state.current_conv_title:
            st.session_state.current_conv_title = generate_conversation_title(
                user_text or display_user_msg, language=lang
            )
        _persist_active_conversation()
    st.session_state.pending_job = {
        "text": user_text,
        "files": uploaded_files,
        "audio": recorded_audio,
    }
    st.rerun()


# ---------------------------------------------------------------------------
# Live Clock-App Alarm Ticker (Web Audio Chime + In-App Alarm Banner)
# ---------------------------------------------------------------------------
enabled_reminders = [r for r in st.session_state.clock_reminders if r.get("enabled", True)]
if enabled_reminders:
    rems_json = json.dumps(enabled_reminders)
    components.html(
        f"""
        <script>
        (function() {{
            const reminders = {rems_json};
            const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
            const parentDoc = window.parent.document;

            function stopAlarmAudio() {{
                if (window.parent.__cureaiBeepTimer) {{
                    clearInterval(window.parent.__cureaiBeepTimer);
                    window.parent.__cureaiBeepTimer = null;
                }}
                if (window.parent.__cureaiBeepStopTimeout) {{
                    clearTimeout(window.parent.__cureaiBeepStopTimeout);
                    window.parent.__cureaiBeepStopTimeout = null;
                }}
                if (window.parent.__cureaiAudioCtx) {{
                    try {{ window.parent.__cureaiAudioCtx.close(); }} catch (e) {{}}
                    window.parent.__cureaiAudioCtx = null;
                }}
            }}

            function playSingleBeep(ctx) {{
                try {{
                    [880, 1046.5].forEach((freq, i) => {{
                        const osc = ctx.createOscillator();
                        const gain = ctx.createGain();
                        osc.type = "sine";
                        osc.frequency.value = freq;
                        gain.gain.setValueAtTime(0.22, ctx.currentTime + i * 0.14);
                        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.18);
                        osc.connect(gain);
                        gain.connect(ctx.destination);
                        osc.start(ctx.currentTime + i * 0.14);
                        osc.stop(ctx.currentTime + i * 0.14 + 0.19);
                    }});
                }} catch (e) {{}}
            }}

            function startTenSecondAlarm() {{
                stopAlarmAudio();
                try {{
                    const ctx = new (window.AudioContext || window.webkitAudioContext)();
                    window.parent.__cureaiAudioCtx = ctx;
                    playSingleBeep(ctx);
                    window.parent.__cureaiBeepTimer = setInterval(() => {{
                        playSingleBeep(ctx);
                    }}, 800);
                    window.parent.__cureaiBeepStopTimeout = setTimeout(() => {{
                        stopAlarmAudio();
                    }}, 10000);
                }} catch (e) {{}}
            }}

            function showAlarmBanner(rem) {{
                startTenSecondAlarm();
                if ("Notification" in window && Notification.permission === "granted") {{
                    new Notification("⏰ CureAI Reminder: " + rem.title, {{ body: rem.task }});
                }}
                let old = parentDoc.getElementById("cureai-clock-alarm");
                if (old) old.remove();
                const banner = parentDoc.createElement("div");
                banner.id = "cureai-clock-alarm";
                banner.style.cssText = (
                    "position:fixed;top:16px;right:16px;z-index:999999;" +
                    "background:linear-gradient(135deg,#0F766E,#134E4A);color:#fff;" +
                    "padding:14px 18px;border-radius:14px;box-shadow:0 10px 25px rgba(0,0,0,0.28);" +
                    "font-family:Inter,sans-serif;max-width:340px;"
                );
                banner.innerHTML = (
                    "<div style='font-weight:800;font-size:15px;margin-bottom:4px;'>⏰ " + rem.time_str + " — " + rem.title + "</div>" +
                    "<div style='font-size:13px;opacity:0.95;margin-bottom:10px;'>" + rem.task + "</div>" +
                    "<button id='cureai-stop-alarm' style='background:#EF4444;color:#fff;border:none;padding:6px 14px;border-radius:999px;font-weight:700;cursor:pointer;'>🛑 Stop Alarm</button>"
                );
                parentDoc.body.appendChild(banner);
                const btn = parentDoc.getElementById("cureai-stop-alarm");
                if (btn) btn.onclick = () => {{
                    stopAlarmAudio();
                    banner.remove();
                }};
            }}

            if (window.parent.__cureaiClockTimer) {{
                clearInterval(window.parent.__cureaiClockTimer);
            }}
            window.parent.__cureaiFiredKeys = window.parent.__cureaiFiredKeys || {{}};

            window.parent.__cureaiClockTimer = setInterval(() => {{
                const now = new Date();
                const hhmm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
                const todayName = dayNames[now.getDay()];
                const todayIso = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");

                reminders.forEach(rem => {{
                    if (rem.time_str !== hhmm) return;
                    const matchMode = (
                        rem.mode === "Every day" ||
                        (rem.mode === "Select days" && Array.isArray(rem.days) && rem.days.includes(todayName)) ||
                        (rem.mode === "Specific date" && rem.date === todayIso)
                    );
                    if (!matchMode) return;
                    const fireKey = rem.id + "_" + todayIso + "_" + hhmm;
                    if (!window.parent.__cureaiFiredKeys[fireKey]) {{
                        window.parent.__cureaiFiredKeys[fireKey] = true;
                        showAlarmBanner(rem);
                    }}
                }});
            }}, 1000);
        }})();
        </script>
        """,
        height=0,
    )
