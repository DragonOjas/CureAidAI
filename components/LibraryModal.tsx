"use client";

import { useEffect, useState } from "react";
import { X, Library, FileImage } from "lucide-react";
import { ChatSession, ThemeMode } from "@/types/chat";

interface LibraryModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  sessions: ChatSession[];
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
}

export default function LibraryModal({
  isOpen,
  theme,
  sessions,
  onClose,
  onSelectSession,
}: LibraryModalProps) {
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

  const uploadedReports = sessions.flatMap((session) =>
    session.messages
      .filter((m) => m.image)
      .map((m) => ({
        id: m.id,
        sessionId: session.id,
        sessionTitle: session.title,
        name: m.image!.name,
        previewUrl: m.image!.previewUrl,
        timestamp: m.timestamp,
      }))
  );

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 transition-all duration-300 ease-in-out ${
        visible ? "bg-black/50 backdrop-blur-sm opacity-100" : "opacity-0"
      }`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg rounded-3xl p-6 border shadow-2xl backdrop-blur-xl transition-all duration-300 ease-in-out ${
          visible ? "scale-100 opacity-100" : "scale-95 opacity-0"
        } ${
          isDark
            ? "bg-[#0B1021]/90 border-white/15 text-slate-100"
            : "bg-white/90 border-slate-200 text-slate-900"
        }`}
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <Library
              className={`w-5 h-5 ${
                isDark ? "text-rose-500" : "text-blue-600"
              }`}
            />
            <h2 className="text-lg font-semibold tracking-tight">
              Medical Report Library
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className={`p-2 rounded-full transition-all duration-300 ease-in-out ${
              isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {uploadedReports.length === 0 ? (
          <div className="py-10 text-center">
            <FileImage className="w-9 h-9 mx-auto mb-2.5 opacity-40" />
            <p className="text-sm opacity-70">
              Uploaded prescriptions and lab reports will appear here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
            {uploadedReports.map((report) => (
              <button
                key={report.id}
                type="button"
                onClick={() => {
                  onSelectSession(report.sessionId);
                  onClose();
                }}
                className={`text-left rounded-2xl overflow-hidden border transition-all duration-300 ease-in-out ${
                  isDark
                    ? "bg-black/60 border-white/10 hover:border-rose-600/60"
                    : "bg-slate-50 border-slate-200 hover:border-blue-400"
                }`}
              >
                <img
                  src={report.previewUrl}
                  alt={report.name}
                  className="h-28 w-full object-cover bg-white"
                />
                <div className="p-2.5">
                  <p className="text-xs font-semibold truncate">
                    {report.name}
                  </p>
                  <p className="text-[11px] opacity-60 truncate mt-0.5">
                    {report.sessionTitle}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
