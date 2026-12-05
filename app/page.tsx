"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import {
  Menu,
  ShieldCheck,
  BellRing,
  X,
  Stethoscope,
  FileText,
  Pill,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import ChatMessage from "@/components/ChatMessage";
import ChatInput from "@/components/ChatInput";
import SettingsModal from "@/components/SettingsModal";
import RemindersModal from "@/components/RemindersModal";
import LibraryModal from "@/components/LibraryModal";
import AuthModal from "@/components/AuthModal";
import SosModal from "@/components/SosModal";
import { auth } from "@/lib/firebase";
import {
  subscribeToUserSessions,
  saveUserSession,
  deleteUserSession,
  subscribeToUserReminders,
  saveUserReminder,
  deleteUserReminder,
} from "@/lib/firestore";
import {
  ChatMessageItem,
  ChatSession,
  ImageAttachment,
  PdfAttachment,
  ReminderItem,
  StructuredMedicalResponse,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  ThemeMode,
} from "@/types/chat";

const QUICK_PROMPTS = [
  {
    icon: Stethoscope,
    title: "Symptom Guidance",
    prompt:
      "I have had a mild fever and body ache since yesterday. What should I monitor?",
  },
  {
    icon: FileText,
    title: "Lab Report Help",
    prompt:
      "My fasting blood sugar is 138 mg/dL and hemoglobin is 11.2 g/dL. Please explain what these values mean.",
  },
  {
    icon: Pill,
    title: "Medication Questions",
    prompt:
      "What common precautions should I keep in mind when taking antibiotics?",
  },
];

interface ToastNotification {
  id: string;
  title: string;
  message: string;
  variant: "reminder" | "pii";
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: {
        transcript: string;
      };
    };
  };
}

function extractPartialExplanation(rawJson: string): string {
  const match = rawJson.match(/"clinical_explanation"\s*:\s*"((?:\\.|[^"\\])*)/);
  if (!match) return "";
  return match[1]
    .replace(/\\n/g, "\n")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function parseStructuredResponse(
  raw: string
): StructuredMedicalResponse | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StructuredMedicalResponse>;
    if (
      typeof parsed.clinical_explanation === "string" &&
      Array.isArray(parsed.caregiver_action_plan)
    ) {
      return {
        clinical_explanation: parsed.clinical_explanation,
        caregiver_action_plan: parsed.caregiver_action_plan.map(String),
        biometrics: Array.isArray(parsed.biometrics)
          ? parsed.biometrics
          : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [language, setLanguage] = useState<SupportedLanguage>("English");
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [redactionTotal, setRedactionTotal] = useState(0);

  // Global CureLive state & refs for seamless voice-to-voice phone call lifecycle
  const [isCureLiveActive, setIsCureLiveActive] = useState(false);
  const [cureLiveError, setCureLiveError] = useState<string | null>(null);
  const isCureLiveActiveRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptRef = useRef("");

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isSosOpen, setIsSosOpen] = useState(false);

  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const bottomRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const handleSendRef = useRef<
    (
      text: string,
      image?: ImageAttachment,
      pdf?: PdfAttachment
    ) => Promise<void>
  >(async () => {});

  const isDark = theme === "dark";

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopCureLive = useCallback(() => {
    isCureLiveActiveRef.current = false;
    setIsCureLiveActive(false);
    clearSilenceTimer();
    transcriptRef.current = "";

    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore if recognition is already stopped
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, [clearSilenceTimer]);

  const startRecognitionInstance = useCallback(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };

    const SpeechRecognitionCtor =
      win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      setCureLiveError("CureLive voice input is not supported in this browser.");
      stopCureLive();
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    const langConfig = SUPPORTED_LANGUAGES.find((l) => l.label === language);
    recognition.lang = langConfig?.speechCode ?? "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let combined = "";
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0]?.transcript ?? "";
      }
      const cleaned = combined.trim();
      transcriptRef.current = cleaned;
      setInput(cleaned);

      clearSilenceTimer();
      silenceTimerRef.current = setTimeout(() => {
        const finalPrompt = transcriptRef.current.trim();
        if (!finalPrompt || !isCureLiveActiveRef.current) return;

        try {
          recognition.stop();
        } catch {
          // Ignore if already stopped
        }

        transcriptRef.current = "";
        setInput("");
        void handleSendRef.current(finalPrompt);
      }, 5000);
    };

    recognition.onerror = (event) => {
      if (event.error === "aborted" || event.error === "no-speech") {
        return;
      }
      setCureLiveError("Could not capture voice. Check microphone permissions.");
      stopCureLive();
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      // Ignore duplicate start calls
    }
  }, [clearSilenceTimer, language, stopCureLive]);

  const speakCureLiveResponse = useCallback(
    (text: string) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        return;
      }

      clearSilenceTimer();
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore if already stopped
      }

      const plainText = text
        .replace(/[#*_`~>-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      if (!plainText) {
        if (isCureLiveActiveRef.current) {
          startRecognitionInstance();
        }
        return;
      }

      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(plainText);
      const langConfig = SUPPORTED_LANGUAGES.find((l) => l.label === language);
      utterance.lang = langConfig?.speechCode ?? "en-US";
      utterance.rate = 1;

      utterance.onend = () => {
        if (isCureLiveActiveRef.current) {
          try {
            recognitionRef.current?.start();
          } catch {
            startRecognitionInstance();
          }
        }
      };

      utterance.onerror = () => {
        if (isCureLiveActiveRef.current) {
          try {
            recognitionRef.current?.start();
          } catch {
            startRecognitionInstance();
          }
        }
      };

      window.speechSynthesis.speak(utterance);
    },
    [clearSilenceTimer, language, startRecognitionInstance]
  );

  const handleToggleCureLive = useCallback(() => {
    setCureLiveError(null);

    if (isCureLiveActiveRef.current) {
      stopCureLive();
      return;
    }

    isCureLiveActiveRef.current = true;
    setIsCureLiveActive(true);
    transcriptRef.current = "";
    startRecognitionInstance();
  }, [startRecognitionInstance, stopCureLive]);

  const showToast = useCallback(
    (
      title: string,
      message: string,
      variant: "reminder" | "pii",
      autoDismissMs?: number
    ) => {
      const toastId = crypto.randomUUID();
      setToasts((prev) => [
        ...prev,
        { id: toastId, title, message, variant },
      ]);
      if (autoDismissMs) {
        setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== toastId));
        }, autoDismissMs);
      }
    },
    []
  );

  // Firebase Auth listener
  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
    });
    return () => unsubscribe();
  }, []);

  // Load UI preferences + request Notification permission
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("cureaid_theme") as ThemeMode;
      if (savedTheme === "light" || savedTheme === "dark") {
        setTheme(savedTheme);
      }

      const savedLang = localStorage.getItem(
        "cureaid_language"
      ) as SupportedLanguage;
      if (savedLang) {
        setLanguage(savedLang);
      }
    } catch {
      // Ignore storage parse errors
    }

    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    }

    return () => {
      stopCureLive();
    };
  }, [stopCureLive]);

  // Firestore real-time sync when signed in; localStorage fallback when signed out
  useEffect(() => {
    if (user?.uid) {
      const unsubSessions = subscribeToUserSessions(user.uid, (cloudSessions) => {
        setSessions(cloudSessions);
      });
      const unsubReminders = subscribeToUserReminders(
        user.uid,
        (cloudReminders) => {
          setReminders(cloudReminders);
        }
      );
      return () => {
        unsubSessions();
        unsubReminders();
      };
    }

    try {
      localStorage.removeItem("cureaid_sessions");
      setSessions([]);

      const savedReminders = localStorage.getItem("cureaid_reminders");
      if (savedReminders) {
        const parsed = JSON.parse(savedReminders) as ReminderItem[];
        const futureOnly = parsed.filter(
          (r) => new Date(r.targetTime).getTime() > Date.now()
        );
        setReminders(futureOnly);
        localStorage.setItem("cureaid_reminders", JSON.stringify(futureOnly));
      } else {
        setReminders([]);
      }
    } catch {
      // Ignore storage parse errors
    }
  }, [user]);

  const triggerReminderAlert = useCallback(
    (reminder: ReminderItem) => {
      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        new Notification("CureAidAI Reminder", {
          body: reminder.message,
        });
      }

      showToast("CureAidAI Reminder", reminder.message, "reminder");

      if (user?.uid) {
        void deleteUserReminder(user.uid, reminder.id);
      } else {
        setReminders((prev) => {
          const updated = prev.filter((r) => r.id !== reminder.id);
          localStorage.setItem("cureaid_reminders", JSON.stringify(updated));
          return updated;
        });
      }
    },
    [showToast, user]
  );

  useEffect(() => {
    const MAX_TIMEOUT_MS = 2_147_483_647;
    const activeTimers = timersRef.current;

    const scheduleReminder = (reminder: ReminderItem) => {
      const remaining = new Date(reminder.targetTime).getTime() - Date.now();
      if (remaining <= 0) {
        activeTimers.delete(reminder.id);
        triggerReminderAlert(reminder);
        return;
      }

      const chunk = Math.min(remaining, MAX_TIMEOUT_MS);
      const timer = setTimeout(() => {
        if (remaining > MAX_TIMEOUT_MS) {
          scheduleReminder(reminder);
        } else {
          activeTimers.delete(reminder.id);
          triggerReminderAlert(reminder);
        }
      }, chunk);

      activeTimers.set(reminder.id, timer);
    };

    reminders.forEach((reminder) => {
      if (activeTimers.has(reminder.id)) return;
      const delay = new Date(reminder.targetTime).getTime() - Date.now();
      if (delay <= 0) return;
      scheduleReminder(reminder);
    });

    return () => {
      activeTimers.forEach((timer, id) => {
        if (!reminders.some((r) => r.id === id)) {
          clearTimeout(timer);
          activeTimers.delete(id);
        }
      });
    };
  }, [reminders, triggerReminderAlert]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isThinking, isStreaming]);

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    localStorage.setItem("cureaid_theme", nextTheme);
  };

  const handleLanguageChange = (nextLang: SupportedLanguage) => {
    setLanguage(nextLang);
    localStorage.setItem("cureaid_language", nextLang);
  };

  const persistSession = (
    sessionId: string,
    updatedMessages: ChatMessageItem[]
  ) => {
    if (!user?.uid) return;

    const firstUserText =
      updatedMessages.find((m) => m.role === "user")?.content ?? "New Chat";
    const title =
      firstUserText.length > 36
        ? `${firstUserText.slice(0, 36)}...`
        : firstUserText;

    const nextSession: ChatSession = {
      id: sessionId,
      title,
      updatedAt: new Date().toISOString(),
      messages: updatedMessages,
    };

    void saveUserSession(user.uid, nextSession);
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setError(null);
    setRedactionTotal(0);
  };

  const handleSelectSession = (sessionId: string) => {
    const found = sessions.find((s) => s.id === sessionId);
    if (!found) return;
    setActiveSessionId(found.id);
    setMessages(found.messages);
    setError(null);
    setRedactionTotal(0);
  };

  const handleDeleteSession = (sessionId: string) => {
    if (user?.uid) {
      void deleteUserSession(user.uid, sessionId);
    } else {
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sessionId);
        localStorage.setItem("cureaid_sessions", JSON.stringify(next));
        return next;
      });
    }
    if (activeSessionId === sessionId) {
      handleNewChat();
    }
  };

  const handleAddReminder = (message: string, targetTime: string) => {
    const newReminder: ReminderItem = {
      id: crypto.randomUUID(),
      message,
      targetTime,
      createdAt: new Date().toISOString(),
    };

    if (user?.uid) {
      void saveUserReminder(user.uid, newReminder);
      return;
    }

    setReminders((prev) => {
      const updated = [...prev, newReminder];
      localStorage.setItem("cureaid_reminders", JSON.stringify(updated));
      return updated;
    });
  };

  const handleDeleteReminder = (id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }

    if (user?.uid) {
      void deleteUserReminder(user.uid, id);
      return;
    }

    setReminders((prev) => {
      const updated = prev.filter((r) => r.id !== id);
      localStorage.setItem("cureaid_reminders", JSON.stringify(updated));
      return updated;
    });
  };

  const handleSignOut = async () => {
    if (!auth) return;
    await signOut(auth);
    handleNewChat();
  };

  const handleSend = async (
    text: string,
    image?: ImageAttachment,
    pdf?: PdfAttachment
  ) => {
    const sessionId = activeSessionId ?? crypto.randomUUID();
    if (!activeSessionId) {
      setActiveSessionId(sessionId);
    }

    const userMessage: ChatMessageItem = {
      id: crypto.randomUUID(),
      role: "user",
      content:
        text ||
        (pdf
          ? `Uploaded ${pdf.name} for analysis.`
          : "Uploaded a medical report image for review."),
      image: image
        ? { previewUrl: image.previewUrl, name: image.name }
        : undefined,
      pdf: pdf ? { name: pdf.name, pageCount: pdf.pageCount } : undefined,
      timestamp: new Date().toISOString(),
    };

    const messagesWithUser = [...messages, userMessage];
    setMessages(messagesWithUser);
    persistSession(sessionId, messagesWithUser);

    setIsThinking(true);
    setIsStreaming(false);
    setError(null);

    try {
      const history = messages.map((m) => ({
        role: m.role === "user" ? ("user" as const) : ("model" as const),
        text: m.structured
          ? m.structured.clinical_explanation
          : m.content,
      }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          language,
          history,
          image: image
            ? { base64: image.base64, mimeType: image.mimeType }
            : undefined,
          documentText: pdf?.extractedText,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Unable to reach CureAidAI.");
      }

      const redactedHeader = Number(
        res.headers.get("X-PII-Redacted-Count") ?? "0"
      );
      if (redactedHeader > 0) {
        setRedactionTotal((prev) => prev + redactedHeader);
        showToast(
          "PII Shield Active",
          `Redacted ${redactedHeader} sensitive item${
            redactedHeader === 1 ? "" : "s"
          } before AI processing.`,
          "pii",
          4000
        );
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error("Streaming response was not available.");
      }

      const assistantId = crypto.randomUUID();
      let rawStreamed = "";
      const decoder = new TextDecoder();

      setIsStreaming(true);

      const initialAssistant: ChatMessageItem = {
        id: assistantId,
        role: "assistant",
        content: "",
        timestamp: new Date().toISOString(),
      };
      let bubbleInserted = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        rawStreamed += decoder.decode(value, { stream: true });

        const partial = extractPartialExplanation(rawStreamed);
        if (partial) {
          setIsThinking(false);
          if (!bubbleInserted) {
            bubbleInserted = true;
            setMessages([
              ...messagesWithUser,
              { ...initialAssistant, content: partial },
            ]);
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: partial } : m
              )
            );
          }
        }
      }

      const structured = parseStructuredResponse(rawStreamed);
      const assistantMessage: ChatMessageItem = {
        ...initialAssistant,
        content: structured ? structured.clinical_explanation : rawStreamed,
        structured: structured ?? undefined,
      };

      const finalMessages = [...messagesWithUser, assistantMessage];
      setMessages(finalMessages);
      persistSession(sessionId, finalMessages);

      if (isCureLiveActiveRef.current) {
        const spokenText = structured
          ? `${structured.clinical_explanation}. ${structured.caregiver_action_plan.join(". ")}`
          : rawStreamed;
        speakCureLiveResponse(spokenText);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong. Try again."
      );
      if (isCureLiveActiveRef.current) {
        startRecognitionInstance();
      }
    } finally {
      setIsThinking(false);
      setIsStreaming(false);
    }
  };

  handleSendRef.current = handleSend;

  return (
    <div
      className={`min-h-screen flex transition-all duration-300 ease-in-out ${
        isDark
          ? "bg-[#0B1021] text-slate-100"
          : "bg-white text-slate-700"
      }`}
    >
      <Sidebar
        theme={theme}
        user={user}
        sessions={sessions}
        activeSessionId={activeSessionId}
        pendingRemindersCount={reminders.length}
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelectSession={handleSelectSession}
        onDeleteSession={handleDeleteSession}
        onOpenReminders={() => setIsRemindersOpen(true)}
        onOpenLibrary={() => setIsLibraryOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenAuth={() => setIsAuthOpen(true)}
        onSignOut={() => void handleSignOut()}
        onOpenSos={() => setIsSosOpen(true)}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        <header
          className={`sticky top-0 z-20 h-16 px-4 sm:px-6 border-b backdrop-blur-md flex items-center justify-between transition-all duration-300 ease-in-out ${
            isDark
              ? "bg-[#0B1021]/80 border-white/10"
              : "bg-white/80 border-slate-200/80"
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open sidebar"
              className={`lg:hidden p-2 rounded-xl transition-all duration-300 ease-in-out ${
                isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
              }`}
            >
              <Menu className="w-5 h-5" />
            </button>
            <span
              className={`text-sm font-semibold tracking-tight ${
                isDark ? "text-white" : "text-slate-900"
              }`}
            >
              CureAidAI
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-all duration-300 ease-in-out ${
                isDark
                  ? "bg-black/70 border border-white/10 text-slate-300"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              <ShieldCheck
                className={`w-3.5 h-3.5 ${
                  isDark ? "text-rose-500" : "text-blue-600"
                }`}
              />
              <span>
                {redactionTotal > 0
                  ? `${redactionTotal} PII Redacted`
                  : "PII Shield Ready"}
              </span>
            </span>

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-all duration-300 ease-in-out ${
                isDark
                  ? "bg-black/70 border-white/15 text-rose-400 hover:border-rose-500"
                  : "bg-white border-slate-200 text-blue-600 hover:border-blue-300"
              }`}
            >
              {language}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 flex flex-col">
          {messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
              <h2
                className={`text-3xl sm:text-4xl font-semibold tracking-tight mb-4 transition-all duration-300 ease-in-out ${
                  isDark ? "text-white" : "text-slate-900"
                }`}
              >
                Need help understanding a prescription or report?
              </h2>
              <p
                className={`text-sm sm:text-base max-w-lg mb-8 ${
                  isDark ? "text-slate-400" : "text-slate-500"
                }`}
              >
                Ask in your preferred language, speak live with CureLive, or
                upload a medical report image or PDF for structured insights.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 w-full max-w-3xl">
                {QUICK_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => void handleSend(item.prompt)}
                      className={`group text-left p-4 rounded-2xl border shadow-sm transition-all duration-300 ease-in-out ${
                        isDark
                          ? "bg-black/60 border-white/10 hover:border-rose-600/60 hover:shadow-[0_0_24px_rgba(225,29,72,0.2)]"
                          : "bg-white border-slate-200/80 hover:border-blue-300 hover:shadow-md"
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center mb-3 transition-all duration-300 ease-in-out ${
                          isDark
                            ? "bg-rose-600/15 text-rose-500 group-hover:bg-rose-600 group-hover:text-white"
                            : "bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3
                        className={`text-sm font-semibold mb-1 ${
                          isDark ? "text-white" : "text-slate-900"
                        }`}
                      >
                        {item.title}
                      </h3>
                      <p
                        className={`text-xs line-clamp-2 ${
                          isDark ? "text-slate-400" : "text-slate-500"
                        }`}
                      >
                        {item.prompt}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex-1 space-y-5 pb-4">
              {messages.map((msg) => (
                <ChatMessage
                  key={msg.id}
                  message={msg}
                  language={language}
                  theme={theme}
                />
              ))}

              {(isThinking || isStreaming) && (
                <div className="flex justify-start items-center gap-2.5">
                  <div
                    className={`rounded-2xl px-4 py-3 border text-sm font-medium animate-pulse transition-all duration-300 ease-in-out ${
                      isDark
                        ? "bg-black/70 border-rose-600/40 text-rose-400"
                        : "bg-slate-50 border-slate-200 text-blue-600"
                    }`}
                  >
                    CureAid is thinking...
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-2xl bg-rose-500/10 border border-rose-500/40 text-rose-500 px-4 py-3 text-sm">
                  {error}
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </main>

        <ChatInput
          theme={theme}
          isLoading={isThinking || isStreaming}
          input={input}
          onInputChange={setInput}
          isCureLiveActive={isCureLiveActive}
          cureLiveError={cureLiveError}
          onToggleCureLive={handleToggleCureLive}
          onSend={(text, image, pdf) => void handleSend(text, image, pdf)}
        />
      </div>

      <SettingsModal
        isOpen={isSettingsOpen}
        theme={theme}
        language={language}
        onClose={() => setIsSettingsOpen(false)}
        onThemeChange={handleThemeChange}
        onLanguageChange={handleLanguageChange}
      />

      <RemindersModal
        isOpen={isRemindersOpen}
        theme={theme}
        reminders={reminders}
        onClose={() => setIsRemindersOpen(false)}
        onAddReminder={handleAddReminder}
        onDeleteReminder={handleDeleteReminder}
      />

      <LibraryModal
        isOpen={isLibraryOpen}
        theme={theme}
        sessions={sessions}
        onClose={() => setIsLibraryOpen(false)}
        onSelectSession={handleSelectSession}
      />

      <AuthModal
        isOpen={isAuthOpen}
        theme={theme}
        onClose={() => setIsAuthOpen(false)}
      />

      <SosModal
        isOpen={isSosOpen}
        theme={theme}
        onClose={() => setIsSosOpen(false)}
      />

      {toasts.length > 0 && (
        <div className="fixed top-5 right-5 z-50 space-y-2.5 max-w-sm w-full px-4 sm:px-0">
          {toasts.map((toast) => {
            const isPii = toast.variant === "pii";
            return (
              <div
                key={toast.id}
                className={`flex items-start justify-between gap-3 p-4 rounded-2xl border shadow-2xl backdrop-blur-xl transition-all duration-300 ease-in-out ${
                  isDark
                    ? "bg-black/90 border-rose-600 text-white shadow-[0_0_24px_rgba(225,29,72,0.45)]"
                    : isPii
                      ? "bg-white/95 border-emerald-500 text-slate-900"
                      : "bg-white/95 border-blue-600 text-slate-900"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {isPii ? (
                    <ShieldCheck
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        isDark ? "text-rose-500" : "text-emerald-600"
                      }`}
                    />
                  ) : (
                    <BellRing
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        isDark ? "text-rose-500" : "text-blue-600"
                      }`}
                    />
                  )}
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider opacity-70">
                      {toast.title}
                    </p>
                    <p className="text-sm font-medium mt-0.5">
                      {toast.message}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                  }
                  aria-label="Dismiss notification"
                  className="p-1 rounded-lg opacity-60 hover:opacity-100 transition-all duration-300 ease-in-out"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
