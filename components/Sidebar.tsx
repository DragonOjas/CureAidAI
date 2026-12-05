"use client";

import {
  HeartPulse,
  SquarePen,
  BellPlus,
  Library,
  Settings,
  Trash2,
  MessageSquare,
  X,
  UserCircle2,
  Siren,
  LogOut,
} from "lucide-react";
import { User } from "firebase/auth";
import { ChatSession, ThemeMode } from "@/types/chat";

interface SidebarProps {
  theme: ThemeMode;
  user: User | null;
  sessions: ChatSession[];
  activeSessionId: string | null;
  pendingRemindersCount: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onOpenReminders: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onOpenSos: () => void;
}

export default function Sidebar({
  theme,
  user,
  sessions,
  activeSessionId,
  pendingRemindersCount,
  isOpenMobile,
  onCloseMobile,
  onNewChat,
  onSelectSession,
  onDeleteSession,
  onOpenReminders,
  onOpenLibrary,
  onOpenSettings,
  onOpenAuth,
  onSignOut,
  onOpenSos,
}: SidebarProps) {
  const isDark = theme === "dark";

  const userLabel =
    user?.displayName || user?.phoneNumber || user?.email || "Signed in";

  const sidebarContent = (
    <aside
      className={`h-full w-72 flex flex-col border-r transition-all duration-300 ease-in-out ${
        isDark
          ? "bg-black/90 border-white/10 text-slate-200"
          : "bg-slate-50/95 border-slate-200 text-slate-700"
      }`}
    >
      {/* Top Area: Permanent Red SOS Button + CureAidAI Branding */}
      <div className="px-4 h-16 flex items-center justify-between border-b border-inherit gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              onOpenSos();
              onCloseMobile();
            }}
            aria-label="Emergency SOS Quick-Dial"
            title="Emergency SOS"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold tracking-wide shadow-[0_0_16px_rgba(225,29,72,0.5)] transition-all duration-300 ease-in-out shrink-0"
          >
            <Siren className="w-3.5 h-3.5" />
            <span>SOS</span>
          </button>

          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0 transition-all duration-300 ease-in-out ${
              isDark
                ? "bg-rose-600 shadow-[0_0_16px_rgba(225,29,72,0.45)]"
                : "bg-blue-600"
            }`}
          >
            <HeartPulse className="w-4 h-4" />
          </div>

          <div className="min-w-0">
            <span
              className={`font-semibold tracking-tight text-sm block truncate ${
                isDark ? "text-white" : "text-slate-900"
              }`}
            >
              CureAidAI
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className={`lg:hidden p-1.5 rounded-lg transition-all duration-300 ease-in-out ${
            isDark ? "hover:bg-white/10" : "hover:bg-slate-200/70"
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Menu Items */}
      <div className="p-3 space-y-1.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-300 ease-in-out ${
            isDark
              ? "bg-rose-600/15 text-rose-400 hover:bg-rose-600 hover:text-white hover:shadow-[0_0_18px_rgba(225,29,72,0.45)]"
              : "bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white"
          }`}
        >
          <SquarePen className="w-4 h-4 shrink-0" />
          <span>New chat</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenReminders();
            onCloseMobile();
          }}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-300 ease-in-out ${
            isDark
              ? "hover:bg-white/10 text-slate-200"
              : "hover:bg-slate-200/70 text-slate-700"
          }`}
        >
          <span className="flex items-center gap-3">
            <BellPlus
              className={`w-4 h-4 shrink-0 ${
                isDark ? "text-rose-500" : "text-blue-600"
              }`}
            />
            <span>Add reminders</span>
          </span>
          {pendingRemindersCount > 0 && (
            <span
              className={`px-2 py-0.5 text-[11px] rounded-full font-semibold ${
                isDark
                  ? "bg-rose-600 text-white"
                  : "bg-blue-100 text-blue-700"
              }`}
            >
              {pendingRemindersCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenLibrary();
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-300 ease-in-out ${
            isDark
              ? "hover:bg-white/10 text-slate-200"
              : "hover:bg-slate-200/70 text-slate-700"
          }`}
        >
          <Library
            className={`w-4 h-4 shrink-0 ${
              isDark ? "text-rose-500" : "text-blue-600"
            }`}
          />
          <span>Library</span>
        </button>
      </div>

      {/* Chat History */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider opacity-50">
          {user ? "Cloud History" : "Recent History"}
        </p>

        {sessions.length === 0 ? (
          <p className="px-3 py-4 text-xs opacity-50">
            {user
              ? "Your recent chats will appear here."
              : "Sign in to save your chat history."}
          </p>
        ) : (
          <div className="space-y-1">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              return (
                <div
                  key={session.id}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm cursor-pointer transition-all duration-300 ease-in-out ${
                    isActive
                      ? isDark
                        ? "bg-white/10 text-white border border-rose-600/40"
                        : "bg-white text-slate-900 shadow-sm border border-slate-200/80"
                      : isDark
                        ? "hover:bg-white/5 text-slate-300"
                        : "hover:bg-slate-200/60 text-slate-600"
                  }`}
                  onClick={() => {
                    onSelectSession(session.id);
                    onCloseMobile();
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{session.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(session.id);
                    }}
                    aria-label="Delete chat"
                    className={`opacity-0 group-hover:opacity-100 p-1 rounded-lg transition-all duration-300 ease-in-out ${
                      isDark
                        ? "hover:bg-rose-600/20 text-rose-400"
                        : "hover:bg-slate-200 text-slate-500"
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Area: Firebase Auth User Profile + Settings Gear */}
      <div
        className={`p-3 border-t flex items-center justify-between gap-1.5 ${
          isDark ? "border-white/10" : "border-slate-200"
        }`}
      >
        {user ? (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={userLabel}
                className="w-7 h-7 rounded-full object-cover shrink-0"
              />
            ) : (
              <UserCircle2
                className={`w-6 h-6 shrink-0 ${
                  isDark ? "text-rose-500" : "text-blue-600"
                }`}
              />
            )}
            <span className="text-xs font-medium truncate">{userLabel}</span>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className={`ml-auto p-1.5 rounded-lg transition-all duration-300 ease-in-out ${
                isDark
                  ? "hover:bg-white/10 text-slate-400 hover:text-rose-400"
                  : "hover:bg-slate-200/80 text-slate-500 hover:text-rose-600"
              }`}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenAuth();
              onCloseMobile();
            }}
            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium flex-1 text-left transition-all duration-300 ease-in-out ${
              isDark
                ? "hover:bg-white/10 text-slate-200"
                : "hover:bg-slate-200/70 text-slate-700"
            }`}
          >
            <UserCircle2
              className={`w-5 h-5 shrink-0 ${
                isDark ? "text-rose-500" : "text-blue-600"
              }`}
            />
            <span className="truncate">Sign-in / Sign-up</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          title="Settings"
          className={`p-2.5 rounded-xl transition-all duration-300 ease-in-out shrink-0 ${
            isDark
              ? "hover:bg-rose-600/20 text-slate-300 hover:text-rose-400"
              : "hover:bg-slate-200/80 text-slate-600 hover:text-blue-600"
          }`}
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-screen sticky top-0 z-30">
        {sidebarContent}
      </div>

      <div
        className={`lg:hidden fixed inset-0 z-40 transition-all duration-300 ease-in-out ${
          isOpenMobile
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
      >
        <div
          className="absolute inset-0 bg-black/50 backdrop-blur-xs"
          onClick={onCloseMobile}
        />
        <div
          className={`relative h-full w-72 transition-all duration-300 ease-in-out ${
            isOpenMobile ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          {sidebarContent}
        </div>
      </div>
    </>
  );
}
