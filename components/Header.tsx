"use client";

import { HeartPulse, Globe, ShieldCheck } from "lucide-react";
import { SUPPORTED_LANGUAGES, SupportedLanguage } from "@/types/chat";

interface HeaderProps {
  language: SupportedLanguage;
  onLanguageChange: (language: SupportedLanguage) => void;
  redactionTotal: number;
}

export default function Header({
  language,
  onLanguageChange,
  redactionTotal,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-20 backdrop-blur-md bg-white/80 border-b border-slate-200/70">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
            <HeartPulse className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 leading-tight">
              CureAidAI
            </h1>
            <p className="text-xs text-slate-500">
              Personal Health Assistant
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-medium"
            title="Emails, phone numbers, and names are automatically redacted before AI processing"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
            <span>
              {redactionTotal > 0
                ? `${redactionTotal} PII Redacted`
                : "PII Protected"}
            </span>
          </div>

          <div className="relative flex items-center">
            <Globe className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none" />
            <select
              aria-label="Select response language"
              value={language}
              onChange={(e) =>
                onLanguageChange(e.target.value as SupportedLanguage)
              }
              className="appearance-none pl-9 pr-8 py-2 rounded-2xl bg-white border border-slate-200 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition cursor-pointer"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.label} value={lang.label}>
                  {lang.label} ({lang.nativeLabel})
                </option>
              ))}
            </select>
            <span className="pointer-events-none absolute right-3 text-xs text-slate-400">
              ▾
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
