"use client";

import { useEffect, useState } from "react";
import { X, BellRing, Trash2, Clock } from "lucide-react";
import { ReminderItem, ThemeMode } from "@/types/chat";

interface RemindersModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  reminders: ReminderItem[];
  onClose: () => void;
  onAddReminder: (message: string, targetTime: string) => void;
  onDeleteReminder: (id: string) => void;
}

export default function RemindersModal({
  isOpen,
  theme,
  reminders,
  onClose,
  onAddReminder,
  onDeleteReminder,
}: RemindersModalProps) {
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState("");
  const [targetTime, setTargetTime] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const isDark = theme === "dark";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!message.trim()) {
      setFormError("Please enter a reminder message.");
      return;
    }
    if (!targetTime) {
      setFormError("Please choose a date and time.");
      return;
    }
    if (new Date(targetTime).getTime() <= Date.now()) {
      setFormError("Please select a future date and time.");
      return;
    }

    onAddReminder(message.trim(), targetTime);
    setMessage("");
    setTargetTime("");
  };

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
            <BellRing
              className={`w-5 h-5 ${
                isDark ? "text-rose-500" : "text-blue-600"
              }`}
            />
            <h2 className="text-lg font-semibold tracking-tight">
              Medication & Care Reminders
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reminders"
            className={`p-2 rounded-full transition-all duration-300 ease-in-out ${
              isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 mb-6">
          <div>
            <label
              htmlFor="reminder-message"
              className="block text-xs font-medium opacity-70 mb-1.5"
            >
              Reminder Message
            </label>
            <input
              id="reminder-message"
              name="reminderMessage"
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Take Paracetamol"
              className={`w-full px-4 py-2.5 rounded-2xl border text-sm transition-all duration-300 ease-in-out focus:outline-none ${
                isDark
                  ? "bg-black/80 border-white/15 text-white placeholder:text-slate-500 focus:border-rose-600"
                  : "bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-blue-600"
              }`}
            />
          </div>

          <div>
            <label
              htmlFor="reminder-datetime"
              className="block text-xs font-medium opacity-70 mb-1.5"
            >
              Date & Time
            </label>
            <input
              id="reminder-datetime"
              name="reminderTargetTime"
              type="datetime-local"
              value={targetTime}
              onChange={(e) => setTargetTime(e.target.value)}
              className={`w-full px-4 py-2.5 rounded-2xl border text-sm transition-all duration-300 ease-in-out focus:outline-none ${
                isDark
                  ? "bg-black/80 border-white/15 text-white focus:border-rose-600 [color-scheme:dark]"
                  : "bg-white border-slate-200 text-slate-900 focus:border-blue-600"
              }`}
            />
          </div>

          {formError && (
            <p className="text-xs text-rose-500 font-medium">{formError}</p>
          )}

          <button
            type="submit"
            className={`w-full py-2.5 rounded-2xl text-sm font-semibold text-white transition-all duration-300 ease-in-out ${
              isDark
                ? "bg-rose-600 hover:bg-rose-500 shadow-[0_0_20px_rgba(225,29,72,0.4)]"
                : "bg-blue-600 hover:bg-blue-500 shadow-sm"
            }`}
          >
            Set Reminder
          </button>
        </form>

        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider opacity-60 mb-2.5">
            Active & Pending Reminders
          </h3>

          {reminders.length === 0 ? (
            <p className="text-sm opacity-55 py-4 text-center">
              No pending reminders scheduled.
            </p>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {reminders.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border transition-all duration-300 ease-in-out ${
                    isDark
                      ? "bg-black/60 border-white/10"
                      : "bg-slate-50 border-slate-200/80"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {item.message}
                    </p>
                    <p className="text-xs opacity-60 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      <span>
                        {new Date(item.targetTime).toLocaleString()}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteReminder(item.id)}
                    aria-label="Delete reminder"
                    className={`p-1.5 rounded-xl transition-all duration-300 ease-in-out ${
                      isDark
                        ? "hover:bg-rose-600/20 text-rose-400"
                        : "hover:bg-slate-200 text-slate-500"
                    }`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
