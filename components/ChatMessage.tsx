"use client";

import { useState, useEffect, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Volume2,
  VolumeX,
  Sparkles,
  User,
  FileText,
  HeartHandshake,
  ClipboardCheck,
  MessageCircle,
} from "lucide-react";
import BiometricsChart from "@/components/BiometricsChart";
import {
  ChatMessageItem,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  ThemeMode,
} from "@/types/chat";

interface ChatMessageProps {
  message: ChatMessageItem;
  language: SupportedLanguage;
  theme: ThemeMode;
}

export default function ChatMessage({
  message,
  language,
  theme,
}: ChatMessageProps) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const isUser = message.role === "user";
  const isDark = theme === "dark";

  const getSpeakableText = useCallback(() => {
    if (message.structured) {
      const explanation = message.structured.clinical_explanation;
      const plan = message.structured.caregiver_action_plan.join(". ");
      return `${explanation}. ${plan}`.trim();
    }
    return message.content
      .replace(/[#*_`~>-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }, [message.content, message.structured]);

  const speakText = useCallback(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }

    const plainText = getSpeakableText();
    if (!plainText) return;

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(plainText);
    const langConfig = SUPPORTED_LANGUAGES.find((l) => l.label === language);
    utterance.lang = langConfig?.speechCode ?? "en-US";
    utterance.rate = 1;

    utterance.onend = () => {
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
    };

    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }, [getSpeakableText, language]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleToggleSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    speakText();
  };

  const handleWhatsAppExport = () => {
    const body = message.structured
      ? `*CureAidAI Summary*\n\n*Simple Explanation:*\n${message.structured.clinical_explanation}\n\n*Caregiver Action Plan:*\n${message.structured.caregiver_action_plan.map((s) => `• ${s}`).join("\n")}`
      : `*CureAidAI Summary*\n\n${message.content}`;

    const shareUrl = `https://wa.me/?text=${encodeURIComponent(body)}`;
    window.open(shareUrl, "_blank", "noopener,noreferrer");
  };

  if (isUser) {
    return (
      <div className="flex justify-end items-end gap-2.5">
        <div
          className={`max-w-[82%] sm:max-w-[72%] text-white rounded-2xl rounded-br-md px-4 py-3 shadow-sm transition-all duration-300 ease-in-out ${
            isDark
              ? "bg-rose-600 shadow-[0_0_20px_rgba(225,29,72,0.28)]"
              : "bg-blue-600"
          }`}
        >
          {message.image && (
            <div className="mb-2.5 overflow-hidden rounded-xl border border-white/20 bg-black/20">
              <img
                src={message.image.previewUrl}
                alt={message.image.name}
                className="max-h-52 w-full object-contain bg-white"
              />
              <p className="px-2.5 py-1 text-[11px] text-white/85 truncate">
                {message.image.name}
              </p>
            </div>
          )}

          {message.pdf && (
            <div className="mb-2.5 flex items-center gap-2 rounded-xl bg-black/20 border border-white/20 px-3 py-2">
              <FileText className="w-4 h-4 shrink-0" />
              <span className="text-xs font-medium truncate">
                {message.pdf.name} ({message.pdf.pageCount}{" "}
                {message.pdf.pageCount === 1 ? "page" : "pages"})
              </span>
            </div>
          )}

          <p className="text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap">
            {message.content}
          </p>
        </div>

        <div
          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all duration-300 ease-in-out ${
            isDark
              ? "bg-black border border-white/15 text-slate-300"
              : "bg-slate-200 text-slate-600"
          }`}
        >
          <User className="w-4 h-4" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start items-start gap-2.5">
      <div
        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 border transition-all duration-300 ease-in-out ${
          isDark
            ? "bg-black border-rose-600/40 text-rose-500 shadow-[0_0_12px_rgba(225,29,72,0.25)]"
            : "bg-blue-50 border-blue-100 text-blue-600"
        }`}
      >
        <Sparkles className="w-4 h-4" />
      </div>

      <div className="flex flex-col gap-2 max-w-[90%] sm:max-w-[85%] flex-1">
        <div className="flex items-start gap-2">
          <div
            className={`flex-1 border rounded-2xl rounded-tl-md px-4 py-4 shadow-sm transition-all duration-300 ease-in-out ${
              isDark
                ? "bg-black/75 border-white/10 text-slate-100"
                : "bg-white border-slate-200/80 text-slate-800"
            }`}
          >
            {message.structured ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Left Column: Clinical Explanation */}
                  <div
                    className={`rounded-xl p-3.5 border transition-all duration-300 ease-in-out ${
                      isDark
                        ? "bg-[#0B1021]/75 border-white/10"
                        : "bg-slate-50/90 border-slate-200/80"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <HeartHandshake
                        className={`w-4 h-4 ${
                          isDark ? "text-rose-500" : "text-blue-600"
                        }`}
                      />
                      <h3 className="text-xs font-semibold uppercase tracking-wider opacity-80">
                        Simple Explanation
                      </h3>
                    </div>
                    <div className="markdown-body text-sm leading-relaxed">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {message.structured.clinical_explanation}
                      </ReactMarkdown>
                    </div>
                  </div>

                  {/* Right Column: Caregiver Action Plan */}
                  <div
                    className={`rounded-xl p-3.5 border transition-all duration-300 ease-in-out ${
                      isDark
                        ? "bg-[#0B1021]/75 border-rose-600/25"
                        : "bg-blue-50/50 border-blue-100"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <ClipboardCheck
                        className={`w-4 h-4 ${
                          isDark ? "text-rose-500" : "text-blue-600"
                        }`}
                      />
                      <h3 className="text-xs font-semibold uppercase tracking-wider opacity-80">
                        Caregiver Action Plan
                      </h3>
                    </div>
                    <ul className="space-y-2 text-sm">
                      {message.structured.caregiver_action_plan.map(
                        (step, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span
                              className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                                isDark ? "bg-rose-500" : "bg-blue-600"
                              }`}
                            />
                            <span className="leading-relaxed">{step}</span>
                          </li>
                        )
                      )}
                    </ul>
                  </div>
                </div>

                {message.structured.biometrics &&
                  message.structured.biometrics.length > 0 && (
                    <BiometricsChart
                      biometrics={message.structured.biometrics}
                      theme={theme}
                    />
                  )}
              </>
            ) : (
              <div className="markdown-body text-sm sm:text-[15px]">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {message.content}
                </ReactMarkdown>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleToggleSpeech}
            aria-label={
              isSpeaking ? "Stop reading response" : "Read response aloud"
            }
            title={isSpeaking ? "Stop speaking" : "Listen to response"}
            className={`mt-1 p-2 rounded-full border transition-all duration-300 ease-in-out shrink-0 ${
              isSpeaking
                ? isDark
                  ? "bg-rose-600 text-white border-rose-600 shadow-[0_0_16px_rgba(225,29,72,0.5)]"
                  : "bg-blue-600 text-white border-blue-600 shadow-sm"
                : isDark
                  ? "bg-black text-slate-300 border-white/15 hover:text-rose-400 hover:border-rose-500/50"
                  : "bg-white text-slate-500 border-slate-200 hover:text-blue-600 hover:border-blue-200 shadow-sm"
            }`}
          >
            {isSpeaking ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Sleek WhatsApp Export Button below AI response */}
        <div className="flex items-center gap-2 pl-1">
          <button
            type="button"
            onClick={handleWhatsAppExport}
            aria-label="Share response via WhatsApp"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all duration-300 ease-in-out ${
              isDark
                ? "bg-black/70 border-white/15 text-emerald-400 hover:bg-emerald-500/15 hover:border-emerald-500/50"
                : "bg-white border-slate-200 text-emerald-600 hover:bg-emerald-50 hover:border-emerald-300 shadow-xs"
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Share on WhatsApp</span>
          </button>
        </div>
      </div>
    </div>
  );
}
