"use client";

import { useEffect, useState } from "react";
import { X, Sun, Moon, Globe } from "lucide-react";
import {
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  ThemeMode,
} from "@/types/chat";

interface SettingsModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  language: SupportedLanguage;
  onClose: () => void;
  onThemeChange: (theme: ThemeMode) => void;
  onLanguageChange: (language: SupportedLanguage) => void;
}

export default function SettingsModal({
  isOpen,
  theme,
  language,
  onClose,
  onThemeChange,
  onLanguageChange,
}: SettingsModalProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const isDark = theme === "dark";

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 transition-all duration-300 ease-in-out ${
        visible ? "bg-black/50 backdrop-blur-sm opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-3xl p-6 border shadow-2xl backdrop-blur-xl transition-all duration-300 ease-in-out ${
          visible ? "scale-100 opacity-100" : "scale-95 opacity-0"
        } ${
          isDark
            ? "bg-[#0B1021]/90 border-white/15 text-slate-100"
            : "bg-white/90 border-slate-200 text-slate-900"
        }`}
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold tracking-tight">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className={`p-2 rounded-full transition-all duration-300 ease-in-out ${
              isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-6">
          {/* System Appearance Toggle */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider opacity-65 mb-2.5">
              System Appearance
            </label>
            <div
              className={`grid grid-cols-2 gap-2 p-1.5 rounded-2xl border transition-all duration-300 ease-in-out ${
                isDark
                  ? "bg-black/70 border-white/10"
                  : "bg-slate-100 border-slate-200"
              }`}
            >
              <button
                type="button"
                onClick={() => onThemeChange("light")}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium transition-all duration-300 ease-in-out ${
                  !isDark
                    ? "bg-white text-blue-600 shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Sun className="w-4 h-4" />
                <span>Light</span>
              </button>

              <button
                type="button"
                onClick={() => onThemeChange("dark")}
                className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium transition-all duration-300 ease-in-out ${
                  isDark
                    ? "bg-rose-600 text-white shadow-[0_0_16px_rgba(225,29,72,0.45)]"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>Dark</span>
              </button>
            </div>
          </div>

          {/* Default Language Dropdown */}
          <div>
            <label
              htmlFor="default-language-select"
              className="block text-xs font-semibold uppercase tracking-wider opacity-65 mb-2.5"
            >
              Default Language
            </label>
            <div className="relative">
              <Globe
                className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                  isDark ? "text-rose-500" : "text-blue-600"
                }`}
              />
              <select
                id="default-language-select"
                value={language}
                onChange={(e) =>
                  onLanguageChange(e.target.value as SupportedLanguage)
                }
                className={`w-full appearance-none pl-10 pr-8 py-3 rounded-2xl border text-sm font-medium transition-all duration-300 ease-in-out focus:outline-none ${
                  isDark
                    ? "bg-black/80 border-white/15 text-white focus:border-rose-600"
                    : "bg-white border-slate-200 text-slate-800 focus:border-blue-600"
                }`}
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.label} value={lang.label}>
                    {lang.label} ({lang.nativeLabel})
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs opacity-60">
                ▾
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
