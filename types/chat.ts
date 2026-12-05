export type SupportedLanguage =
  | "English"
  | "Hindi"
  | "Marathi"
  | "Bengali"
  | "Tamil";

export type ThemeMode = "light" | "dark";

export const SUPPORTED_LANGUAGES: {
  label: SupportedLanguage;
  nativeLabel: string;
  speechCode: string;
}[] = [
  { label: "English", nativeLabel: "English", speechCode: "en-US" },
  { label: "Hindi", nativeLabel: "हिन्दी", speechCode: "hi-IN" },
  { label: "Marathi", nativeLabel: "मराठी", speechCode: "mr-IN" },
  { label: "Bengali", nativeLabel: "বাংলা", speechCode: "bn-IN" },
  { label: "Tamil", nativeLabel: "தமிழ்", speechCode: "ta-IN" },
];

export interface ImageAttachment {
  base64: string;
  mimeType: string;
  name: string;
  previewUrl: string;
}

export interface PdfAttachment {
  name: string;
  extractedText: string;
  pageCount: number;
}

export interface BiometricPoint {
  name: string;
  value: number;
  unit: string;
  referenceMin?: number;
  referenceMax?: number;
  status?: "normal" | "low" | "high";
}

export interface StructuredMedicalResponse {
  clinical_explanation: string;
  caregiver_action_plan: string[];
  biometrics?: BiometricPoint[];
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  structured?: StructuredMedicalResponse;
  image?: {
    previewUrl: string;
    name: string;
  };
  pdf?: {
    name: string;
    pageCount: number;
  };
  timestamp: string;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessageItem[];
}

export interface ReminderItem {
  id: string;
  message: string;
  targetTime: string;
  createdAt: string;
}

export interface ChatApiRequest {
  message: string;
  language: SupportedLanguage;
  history?: {
    role: "user" | "model";
    text: string;
  }[];
  image?: {
    base64: string;
    mimeType: string;
  };
  documentText?: string;
}
