"use client";

import { useRef, useState, useEffect } from "react";
import {
  Plus,
  Mic,
  ArrowUp,
  ImagePlus,
  MonitorUp,
  X,
  FileUp,
  FileText,
} from "lucide-react";
import { extractPdfText } from "@/lib/pdf";
import {
  ImageAttachment,
  PdfAttachment,
  ThemeMode,
} from "@/types/chat";

interface ChatInputProps {
  theme: ThemeMode;
  isLoading: boolean;
  input: string;
  onInputChange: (value: string) => void;
  isCureLiveActive: boolean;
  cureLiveError: string | null;
  onToggleCureLive: () => void;
  onSend: (
    text: string,
    image?: ImageAttachment,
    pdf?: PdfAttachment
  ) => void;
}

export default function ChatInput({
  theme,
  isLoading,
  input,
  onInputChange,
  isCureLiveActive,
  cureLiveError,
  onToggleCureLive,
  onSend,
}: ChatInputProps) {
  const [imageAttachment, setImageAttachment] =
    useState<ImageAttachment | null>(null);
  const [pdfAttachment, setPdfAttachment] = useState<PdfAttachment | null>(
    null
  );
  const [isParsingPdf, setIsParsingPdf] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isDark = theme === "dark";

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [input]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setShowAttachMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    setShowAttachMenu(false);
    setInputError(null);
    if (!file) return;

    if (
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf")
    ) {
      setIsParsingPdf(true);
      try {
        const { text, pageCount } = await extractPdfText(file);
        if (!text) {
          setInputError(
            "No selectable text found in this PDF. Try uploading a clear image instead."
          );
          return;
        }
        setImageAttachment(null);
        setPdfAttachment({
          name: file.name,
          extractedText: text,
          pageCount,
        });
      } catch {
        setInputError("Failed to parse PDF. Please check the file.");
      } finally {
        setIsParsingPdf(false);
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(",")[1];
      setPdfAttachment(null);
      setImageAttachment({
        base64,
        mimeType: file.type || "image/png",
        name: file.name,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleShareScreen = async () => {
    setShowAttachMenu(false);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setInputError("Screen sharing is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
      });
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();

      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

      stream.getTracks().forEach((track) => track.stop());

      const dataUrl = canvas.toDataURL("image/png");
      const base64 = dataUrl.split(",")[1];
      setPdfAttachment(null);
      setImageAttachment({
        base64,
        mimeType: "image/png",
        name: "screen-capture.png",
        previewUrl: dataUrl,
      });
    } catch {
      // User cancelled screen capture
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isLoading || isParsingPdf) return;
    if (!input.trim() && !imageAttachment && !pdfAttachment) return;

    onSend(
      input.trim(),
      imageAttachment ?? undefined,
      pdfAttachment ?? undefined
    );
    onInputChange("");
    setImageAttachment(null);
    setPdfAttachment(null);
    setInputError(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const hasAttachment = Boolean(imageAttachment || pdfAttachment);
  const displayedError = inputError || cureLiveError;

  return (
    <div
      className={`sticky bottom-0 z-10 pt-3 pb-4 px-4 sm:px-6 transition-all duration-300 ease-in-out ${
        isDark
          ? "bg-gradient-to-t from-[#0B1021] via-[#0B1021]/95 to-transparent"
          : "bg-gradient-to-t from-white via-white/95 to-transparent"
      }`}
    >
      <div className="max-w-3xl mx-auto">
        {displayedError && (
          <p className="text-xs text-rose-500 text-center mb-2">
            {displayedError}
          </p>
        )}

        <form
          onSubmit={handleSubmit}
          className={`relative border shadow-lg transition-all duration-300 ease-in-out ${
            hasAttachment || input.includes("\n") || input.length > 60
              ? "rounded-3xl p-3"
              : "rounded-full px-3 py-2"
          } ${
            isDark
              ? "bg-black border-white/15 text-white shadow-[0_10px_35px_rgba(0,0,0,0.65)]"
              : "bg-slate-100/95 border-slate-200 text-slate-900 shadow-[0_8px_30px_rgba(15,23,42,0.08)]"
          }`}
        >
          {imageAttachment && (
            <div
              className={`mb-2.5 flex items-center gap-3 rounded-2xl p-2 pr-3 w-fit max-w-full ${
                isDark ? "bg-white/10" : "bg-white border border-slate-200"
              }`}
            >
              <img
                src={imageAttachment.previewUrl}
                alt={imageAttachment.name}
                className="w-11 h-11 rounded-xl object-cover bg-white shrink-0"
              />
              <span
                className={`text-xs truncate max-w-[180px] ${
                  isDark ? "text-slate-200" : "text-slate-700"
                }`}
              >
                {imageAttachment.name}
              </span>
              <button
                type="button"
                onClick={() => setImageAttachment(null)}
                aria-label="Remove image attachment"
                className={`p-1 rounded-full transition-all duration-300 ease-in-out ${
                  isDark
                    ? "hover:bg-white/15 text-slate-400 hover:text-white"
                    : "hover:bg-slate-100 text-slate-500 hover:text-slate-800"
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pdfAttachment && (
            <div
              className={`mb-2.5 flex items-center gap-2.5 rounded-2xl px-3 py-2 w-fit max-w-full ${
                isDark ? "bg-white/10" : "bg-white border border-slate-200"
              }`}
            >
              <FileText
                className={`w-4 h-4 shrink-0 ${
                  isDark ? "text-rose-400" : "text-blue-600"
                }`}
              />
              <span
                className={`text-xs truncate max-w-[220px] ${
                  isDark ? "text-slate-200" : "text-slate-700"
                }`}
              >
                {pdfAttachment.name} ({pdfAttachment.pageCount}{" "}
                {pdfAttachment.pageCount === 1 ? "page" : "pages"})
              </span>
              <button
                type="button"
                onClick={() => setPdfAttachment(null)}
                aria-label="Remove PDF attachment"
                className={`p-1 rounded-full transition-all duration-300 ease-in-out ${
                  isDark
                    ? "hover:bg-white/15 text-slate-400 hover:text-white"
                    : "hover:bg-slate-100 text-slate-500 hover:text-slate-800"
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-1.5 sm:gap-2">
            {/* Left: "+" icon */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setShowAttachMenu((prev) => !prev)}
                aria-label="More attachment options"
                title="More options"
                className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all duration-300 ease-in-out shrink-0 ${
                  isDark
                    ? "bg-white/10 hover:bg-white/20 text-slate-200"
                    : "bg-white hover:bg-slate-200/70 text-slate-700 border border-slate-200/80 shadow-xs"
                }`}
              >
                <Plus className="w-5 h-5" />
              </button>

              {showAttachMenu && (
                <div
                  className={`absolute bottom-13 left-0 w-56 rounded-2xl shadow-xl border p-1.5 z-30 transition-all duration-300 ease-in-out ${
                    isDark
                      ? "bg-[#0B1021] border-white/15 text-slate-100"
                      : "bg-white border-slate-200 text-slate-800"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-xl transition-all duration-300 ease-in-out text-left ${
                      isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
                    }`}
                  >
                    <ImagePlus
                      className={`w-4 h-4 ${
                        isDark ? "text-rose-500" : "text-blue-600"
                      }`}
                    />
                    <span>Upload image or PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareScreen}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-xl transition-all duration-300 ease-in-out text-left ${
                      isDark ? "hover:bg-white/10" : "hover:bg-slate-100"
                    }`}
                  >
                    <MonitorUp
                      className={`w-4 h-4 ${
                        isDark ? "text-rose-500" : "text-blue-600"
                      }`}
                    />
                    <span>Share screen</span>
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                id="medical-report-upload"
                name="medicalReportUpload"
                aria-label="Upload medical report image or PDF"
                type="file"
                accept="image/*,application/pdf,.pdf"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {/* Left: Dedicated "Upload medical report" button (Image or PDF) */}
            <button
              type="button"
              disabled={isParsingPdf}
              onClick={() => fileInputRef.current?.click()}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium transition-all duration-300 ease-in-out shrink-0 disabled:opacity-50 ${
                isDark
                  ? "bg-white/10 hover:bg-white/20 text-slate-200"
                  : "bg-white hover:bg-slate-200/70 text-slate-700 border border-slate-200/80 shadow-xs"
              }`}
            >
              <FileUp
                className={`w-3.5 h-3.5 ${
                  isDark ? "text-rose-400" : "text-blue-600"
                }`}
              />
              <span>
                {isParsingPdf ? "Parsing PDF..." : "Upload medical report"}
              </span>
            </button>

            {/* Main text input area (auto-grows without scrollbar) */}
            <textarea
              ref={textareaRef}
              id="chat-prompt-input"
              name="chatPrompt"
              aria-label="Ask about symptoms, prescriptions, or reports"
              rows={1}
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isCureLiveActive
                  ? "CureLive active — speak naturally..."
                  : "Ask about symptoms or reports..."
              }
              className={`flex-1 bg-transparent text-sm sm:text-[15px] focus:outline-none resize-none overflow-hidden py-2 px-1.5 max-h-36 leading-relaxed ${
                isDark
                  ? "text-white placeholder:text-slate-400"
                  : "text-slate-900 placeholder:text-slate-400"
              }`}
            />

            {/* Right: "CureLive" / "Stop CureLive" button with expanding glowing waveform UI */}
            <button
              type="button"
              onClick={onToggleCureLive}
              aria-label={
                isCureLiveActive ? "Stop CureLive" : "Start CureLive voice"
              }
              className={`h-9 sm:h-10 rounded-full flex items-center gap-2 px-3 transition-all duration-300 ease-in-out shrink-0 ${
                isCureLiveActive
                  ? isDark
                    ? "bg-rose-600 text-white shadow-[0_0_24px_rgba(225,29,72,0.75)] px-4"
                    : "bg-blue-600 text-white shadow-[0_0_24px_rgba(37,99,235,0.65)] px-4"
                  : isDark
                    ? "bg-white/10 hover:bg-white/20 text-slate-200"
                    : "bg-white hover:bg-slate-200/70 text-slate-700 border border-slate-200/80 shadow-xs"
              }`}
            >
              <Mic className="w-4 h-4 shrink-0" />
              <span className="text-xs font-semibold tracking-tight">
                {isCureLiveActive ? "Stop CureLive" : "CureLive"}
              </span>
              <span
                className={`flex items-center gap-0.5 overflow-hidden transition-all duration-300 ease-in-out ${
                  isCureLiveActive ? "w-6 opacity-100" : "w-0 opacity-0"
                }`}
              >
                <span className="w-1 h-3.5 rounded-full bg-white curelive-bar [animation-delay:0ms]" />
                <span className="w-1 h-4 rounded-full bg-white curelive-bar [animation-delay:180ms]" />
                <span className="w-1 h-3 rounded-full bg-white curelive-bar [animation-delay:360ms]" />
              </span>
            </button>

            {/* Primary Send Button */}
            <button
              type="submit"
              disabled={
                isLoading ||
                isParsingPdf ||
                (!input.trim() && !imageAttachment && !pdfAttachment)
              }
              aria-label="Send message"
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full text-white flex items-center justify-center transition-all duration-300 ease-in-out shrink-0 disabled:opacity-40 ${
                isDark
                  ? "bg-rose-600 hover:bg-rose-500 shadow-[0_0_16px_rgba(225,29,72,0.45)]"
                  : "bg-blue-600 hover:bg-blue-500 shadow-sm"
              }`}
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </form>

        <p
          className={`mt-2.5 text-center text-[11px] sm:text-xs transition-all duration-300 ease-in-out ${
            isDark ? "text-slate-400" : "text-slate-500"
          }`}
        >
          🚨 Disclaimer: CureAidAI is an AI assistant, not a doctor. Always
          consult a professional.
        </p>
      </div>
    </div>
  );
}
