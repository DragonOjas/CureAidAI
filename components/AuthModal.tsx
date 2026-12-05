"use client";

import { useEffect, useRef, useState } from "react";
import {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  ConfirmationResult,
} from "firebase/auth";
import { X, Phone, ShieldCheck, KeyRound, Mail, Lock } from "lucide-react";
import { auth, googleProvider, isFirebaseConfigured } from "@/lib/firebase";
import { ThemeMode } from "@/types/chat";

interface AuthModalProps {
  isOpen: boolean;
  theme: ThemeMode;
  onClose: () => void;
}

export default function AuthModal({ isOpen, theme, onClose }: AuthModalProps) {
  const [visible, setVisible] = useState(false);
  const [authTab, setAuthTab] = useState<"email" | "phone">("email");
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("+91");
  const [otp, setOtp] = useState("");
  const [confirmationResult, setConfirmationResult] =
    useState<ConfirmationResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    if (isOpen) {
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
    setAuthError(null);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
    };
  }, []);

  if (!isOpen) return null;

  const isDark = theme === "dark";

  const handleGoogleSignIn = async () => {
    if (!auth || !googleProvider) {
      setAuthError(
        "Firebase is not configured yet. Add your NEXT_PUBLIC_FIREBASE_* keys to .env.local."
      );
      return;
    }

    setIsLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      onClose();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Google sign-in failed."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth) {
      setAuthError(
        "Firebase is not configured yet. Add your NEXT_PUBLIC_FIREBASE_* keys to .env.local."
      );
      return;
    }

    if (!email.trim() || password.length < 6) {
      setAuthError("Enter a valid email and a password of at least 6 characters.");
      return;
    }

    setIsLoading(true);
    setAuthError(null);
    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      setEmail("");
      setPassword("");
      onClose();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Email authentication failed."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth) {
      setAuthError(
        "Firebase is not configured yet. Add your NEXT_PUBLIC_FIREBASE_* keys to .env.local."
      );
      return;
    }

    const trimmed = phoneNumber.trim();
    if (!/^\+\d{10,15}$/.test(trimmed)) {
      setAuthError(
        "Enter a valid phone number with country code (e.g. +919876543210)."
      );
      return;
    }

    setIsLoading(true);
    setAuthError(null);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(
          auth,
          "recaptcha-container",
          { size: "invisible" }
        );
      }

      const result = await signInWithPhoneNumber(
        auth,
        trimmed,
        recaptchaRef.current
      );
      setConfirmationResult(result);
    } catch (err) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      setAuthError(
        err instanceof Error ? err.message : "Failed to send OTP."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;

    setIsLoading(true);
    setAuthError(null);
    try {
      await confirmationResult.confirm(otp.trim());
      setConfirmationResult(null);
      setOtp("");
      onClose();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Invalid OTP. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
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
        className={`w-full max-w-md rounded-3xl p-6 border shadow-2xl backdrop-blur-xl transition-all duration-300 ease-in-out ${
          visible ? "scale-100 opacity-100" : "scale-95 opacity-0"
        } ${
          isDark
            ? "bg-[#0B1021]/95 border-white/15 text-slate-100"
            : "bg-white/95 border-slate-200 text-slate-900"
        }`}
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className={`w-5 h-5 ${
                isDark ? "text-rose-500" : "text-blue-600"
              }`}
            />
            <h2 className="text-lg font-semibold tracking-tight">
              Sign in to CureAidAI
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in modal"
            className={`p-2 rounded-full transition-all duration-300 ease-in-out ${
              isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs opacity-70 mb-5">
          Sync your medical chat history and medication reminders securely across
          devices.
        </p>

        {!isFirebaseConfigured && (
          <div className="mb-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-500">
            Firebase env vars are not set in <code>.env.local</code> yet.
          </div>
        )}

        {/* Google Auth */}
        <button
          type="button"
          disabled={isLoading}
          onClick={handleGoogleSignIn}
          className={`w-full py-2.5 px-4 rounded-2xl border text-sm font-semibold flex items-center justify-center gap-2.5 transition-all duration-300 ease-in-out disabled:opacity-50 ${
            isDark
              ? "bg-white text-slate-900 border-white hover:bg-slate-100"
              : "bg-white text-slate-800 border-slate-300 hover:bg-slate-50 shadow-sm"
          }`}
        >
          <span>Continue with Google</span>
        </button>

        <div className="my-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-current opacity-15" />
          <span className="text-[11px] uppercase tracking-wider opacity-50">
            or continue with
          </span>
          <div className="h-px flex-1 bg-current opacity-15" />
        </div>

        <div
          className={`grid grid-cols-2 gap-1.5 p-1 rounded-2xl border mb-4 ${
            isDark
              ? "bg-black/60 border-white/10"
              : "bg-slate-100 border-slate-200"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setAuthTab("email");
              setAuthError(null);
            }}
            className={`py-2 rounded-xl text-xs font-semibold transition-all duration-300 ease-in-out ${
              authTab === "email"
                ? isDark
                  ? "bg-rose-600 text-white"
                  : "bg-white text-blue-600 shadow-xs"
                : "opacity-65 hover:opacity-100"
            }`}
          >
            Email & Password
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthTab("phone");
              setAuthError(null);
            }}
            className={`py-2 rounded-xl text-xs font-semibold transition-all duration-300 ease-in-out ${
              authTab === "phone"
                ? isDark
                  ? "bg-rose-600 text-white"
                  : "bg-white text-blue-600 shadow-xs"
                : "opacity-65 hover:opacity-100"
            }`}
          >
            Phone OTP
          </button>
        </div>

        {authTab === "email" ? (
          <form onSubmit={handleEmailAuth} className="space-y-3">
            <div>
              <label className="block text-xs font-medium opacity-70 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={`w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm transition-all duration-300 ease-in-out focus:outline-none ${
                    isDark
                      ? "bg-black/80 border-white/15 text-white focus:border-rose-600"
                      : "bg-white border-slate-200 text-slate-900 focus:border-blue-600"
                  }`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium opacity-70 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className={`w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm transition-all duration-300 ease-in-out focus:outline-none ${
                    isDark
                      ? "bg-black/80 border-white/15 text-white focus:border-rose-600"
                      : "bg-white border-slate-200 text-slate-900 focus:border-blue-600"
                  }`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full py-2.5 rounded-2xl text-sm font-semibold text-white transition-all duration-300 ease-in-out disabled:opacity-50 ${
                isDark
                  ? "bg-rose-600 hover:bg-rose-500 shadow-[0_0_20px_rgba(225,29,72,0.4)]"
                  : "bg-blue-600 hover:bg-blue-500 shadow-sm"
              }`}
            >
              {isLoading
                ? "Please wait..."
                : isSignUp
                  ? "Create Account"
                  : "Sign In"}
            </button>

            <button
              type="button"
              onClick={() => setIsSignUp((prev) => !prev)}
              className="w-full text-xs opacity-75 hover:opacity-100 underline pt-1"
            >
              {isSignUp
                ? "Already have an account? Sign in"
                : "New to CureAidAI? Create an account"}
            </button>
          </form>
        ) : !confirmationResult ? (
          <form onSubmit={handleSendOtp} className="space-y-3">
            <div>
              <label className="block text-xs font-medium opacity-70 mb-1.5">
                Phone Number (with country code)
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+919876543210"
                  className={`w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm transition-all duration-300 ease-in-out focus:outline-none ${
                    isDark
                      ? "bg-black/80 border-white/15 text-white focus:border-rose-600"
                      : "bg-white border-slate-200 text-slate-900 focus:border-blue-600"
                  }`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full py-2.5 rounded-2xl text-sm font-semibold text-white transition-all duration-300 ease-in-out disabled:opacity-50 ${
                isDark
                  ? "bg-rose-600 hover:bg-rose-500 shadow-[0_0_20px_rgba(225,29,72,0.4)]"
                  : "bg-blue-600 hover:bg-blue-500 shadow-sm"
              }`}
            >
              {isLoading ? "Sending OTP..." : "Send OTP"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3">
            <div>
              <label className="block text-xs font-medium opacity-70 mb-1.5">
                Enter 6-Digit OTP
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="123456"
                  className={`w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm tracking-widest transition-all duration-300 ease-in-out focus:outline-none ${
                    isDark
                      ? "bg-black/80 border-white/15 text-white focus:border-rose-600"
                      : "bg-white border-slate-200 text-slate-900 focus:border-blue-600"
                  }`}
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmationResult(null);
                  setOtp("");
                }}
                className={`px-4 py-2.5 rounded-2xl text-sm font-medium border transition-all duration-300 ease-in-out ${
                  isDark
                    ? "border-white/15 hover:bg-white/10"
                    : "border-slate-200 hover:bg-slate-100"
                }`}
              >
                Back
              </button>
              <button
                type="submit"
                disabled={isLoading || otp.trim().length < 6}
                className={`flex-1 py-2.5 rounded-2xl text-sm font-semibold text-white transition-all duration-300 ease-in-out disabled:opacity-50 ${
                  isDark
                    ? "bg-rose-600 hover:bg-rose-500 shadow-[0_0_20px_rgba(225,29,72,0.4)]"
                    : "bg-blue-600 hover:bg-blue-500 shadow-sm"
                }`}
              >
                {isLoading ? "Verifying..." : "Verify & Sign In"}
              </button>
            </div>
          </form>
        )}

        {authError && (
          <p className="mt-3 text-xs text-rose-500 font-medium">{authError}</p>
        )}

        <div id="recaptcha-container" />
      </div>
    </div>
  );
}
