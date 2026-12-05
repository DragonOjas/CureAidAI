"use client";

import { useEffect, useState } from "react";
import { X, PhoneCall, Siren, Ambulance, HeartHandshake } from "lucide-react";
import { ThemeMode } from "@/types/chat";

interface SosModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  onClose: () => void;
}

const EMERGENCY_NUMBERS = [
  {
    label: "Ambulance: 108",
    number: "108",
    description: "24/7 Emergency Medical & Trauma Response",
    icon: Ambulance,
  },
  {
    label: "Health Helpline: 104",
    number: "104",
    description: "Medical Advice & Public Health Helpline",
    icon: HeartHandshake,
  },
  {
    label: "National Emergency: 112",
    number: "112",
    description: "All-in-One Emergency Assistance",
    icon: Siren,
  },
];

export default function SosModal({ isOpen, theme, onClose }: SosModalProps) {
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
        visible ? "bg-black/60 backdrop-blur-sm opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-3xl p-6 border shadow-2xl backdrop-blur-xl transition-all duration-300 ease-in-out ${
          visible ? "scale-100 opacity-100" : "scale-95 opacity-0"
        } ${
          isDark
            ? "bg-[#0B1021]/95 border-rose-600/40 text-slate-100"
            : "bg-white/95 border-rose-200 text-slate-900"
        }`}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-[0_0_16px_rgba(225,29,72,0.5)]">
              <Siren className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Emergency SOS Quick-Dial
              </h2>
              <p className="text-xs opacity-70">
                Tap any number below for one-click calling
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close SOS modal"
            className={`p-2 rounded-full transition-all duration-300 ease-in-out ${
              isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 mt-4">
          {EMERGENCY_NUMBERS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.number}
                href={`tel:${item.number}`}
                className={`flex items-center justify-between gap-3 p-4 rounded-2xl border transition-all duration-300 ease-in-out ${
                  isDark
                    ? "bg-black/70 border-rose-600/35 hover:border-rose-500 hover:bg-rose-600/15"
                    : "bg-rose-50/60 border-rose-200 hover:bg-rose-100/70"
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold">{item.label}</p>
                    <p className="text-xs opacity-70">{item.description}</p>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-600 text-white text-xs font-semibold shrink-0 shadow-sm">
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Call</span>
                </span>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
