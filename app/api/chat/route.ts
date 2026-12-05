import { NextRequest, NextResponse } from "next/server";
import {
  GoogleGenerativeAI,
  Part,
  SchemaType,
  ResponseSchema,
} from "@google/generative-ai";
import { redactPII } from "@/lib/pii";
import { ChatApiRequest, SupportedLanguage } from "@/types/chat";

const ALLOWED_LANGUAGES: SupportedLanguage[] = [
  "English",
  "Hindi",
  "Marathi",
  "Bengali",
  "Tamil",
];

const RESPONSE_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    clinical_explanation: {
      type: SchemaType.STRING,
      description:
        "Clear, compassionate explanation in simple everyday terms for the patient. Include exact quoted source sentences as citations when answering from an uploaded PDF or report.",
    },
    caregiver_action_plan: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
      description:
        "Actionable, safe next-step bullet points for the patient or caregiver (e.g., questions for a doctor, standard first-aid steps, or monitoring advice).",
    },
    biometrics: {
      type: SchemaType.ARRAY,
      description:
        "Optional list of numeric lab or vital values detected in the user message, image, or PDF (e.g., Blood Sugar, Hemoglobin, LDL, Blood Pressure).",
      items: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          value: { type: SchemaType.NUMBER },
          unit: { type: SchemaType.STRING },
          referenceMin: { type: SchemaType.NUMBER },
          referenceMax: { type: SchemaType.NUMBER },
          status: {
            type: SchemaType.STRING,
            format: "enum",
            enum: ["normal", "low", "high"],
          },
        },
        required: ["name", "value", "unit"],
      },
    },
  },
  required: ["clinical_explanation", "caregiver_action_plan"],
};

function buildSystemPrompt(language: SupportedLanguage): string {
  return [
    "You are CureAidAI, a calm, empathetic, and safety-first AI health assistant.",
    `Respond strictly in ${language} inside the JSON string fields.`,
    "ANTI-HALLUCINATION SHIELD: Never invent medical facts. Only explain the contents of uploaded reports, standard first-aid protocols, or widely recognized general self-care information. Do not provide a formal diagnosis or personalized prescription treatment plan—clearly state that you are an AI, not a doctor.",
    "MINOR SYMPTOMS (INDIA OTC GUIDANCE): For common minor symptoms (such as mild fever, headache, stomach acidity/pain, cough, dizziness, or mild vomiting), you may mention standard over-the-counter (OTC) relief options commonly available at pharmacies in India (for example, paracetamol, oral rehydration salts/ORS, antacids, or basic cough lozenges) as general information, and always remind the user to confirm dosage, age suitability, and allergies with a pharmacist or doctor.",
    "MAJOR EMERGENCIES (FIRST-AID PROTOCOLS): For urgent situations (such as snake bites, dog/animal bites, or suspected broken bones/fractures), immediately provide clear, step-by-step standard emergency first-aid procedures (such as immobilizing an injured limb, washing an animal bite gently with soap and running water, keeping a snake-bite victim still without cutting or tying tight tourniquets, and urgently calling emergency services 108/112 or reaching the nearest hospital).",
    "RAG-LITE CITATION RULE: When answering questions based on an uploaded PDF or medical document, quote the exact source sentence from the document as a citation inside clinical_explanation.",
    "EMPATHY MODE OUTPUT: Return valid JSON matching the schema with clinical_explanation (simple patient-friendly terms) and caregiver_action_plan (concise actionable bullet points).",
    "BIOMETRICS EXTRACTION: Only include the biometrics array if explicit numeric lab or vital measurements (such as blood sugar, hemoglobin, cholesterol, HbA1c, or heart rate) are present in the input or uploaded report.",
  ].join(" ");
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /503|429|Service Unavailable|high demand|overloaded/i.test(msg);
}

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY is not configured. Add it to your .env.local file and restart the server.",
        },
        { status: 500 }
      );
    }

    const body = (await req.json()) as ChatApiRequest;
    const rawMessage = body.message?.trim() ?? "";
    const rawDocumentText = body.documentText?.trim() ?? "";
    const language: SupportedLanguage = ALLOWED_LANGUAGES.includes(
      body.language
    )
      ? body.language
      : "English";

    if (!rawMessage && !body.image?.base64 && !rawDocumentText) {
      return NextResponse.json(
        {
          error:
            "Please enter a message or attach a medical report image or PDF.",
        },
        { status: 400 }
      );
    }

    const messageRedaction = redactPII(rawMessage);
    const docRedaction = redactPII(rawDocumentText);
    const totalRedacted =
      messageRedaction.redactionCount + docRedaction.redactionCount;

    const sanitizedHistory = (body.history ?? []).map((item) => ({
      role: item.role,
      parts: [
        {
          text:
            item.role === "user"
              ? redactPII(item.text).sanitizedText
              : item.text,
        },
      ],
    }));

    const userParts: Part[] = [];
    const combinedPromptParts: string[] = [];

    if (messageRedaction.sanitizedText) {
      combinedPromptParts.push(messageRedaction.sanitizedText);
    }
    if (docRedaction.sanitizedText) {
      combinedPromptParts.push(
        `Uploaded PDF Document Content:\n"""\n${docRedaction.sanitizedText.slice(0, 24000)}\n"""`
      );
    }

    if (combinedPromptParts.length > 0) {
      userParts.push({ text: combinedPromptParts.join("\n\n") });
    } else if (body.image?.base64) {
      userParts.push({
        text: "Please review this medical report image, explain the key findings in simple terms, and extract any numeric biometrics if present.",
      });
    }

    if (body.image?.base64 && body.image?.mimeType) {
      userParts.push({
        inlineData: {
          data: body.image.base64,
          mimeType: body.image.mimeType,
        },
      });
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const systemInstruction = buildSystemPrompt(language);

    const openStreamForModel = async (modelName: string) => {
      const model = genAI.getGenerativeModel({
        model: modelName,
        systemInstruction,
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
        },
      });
      const chat = model.startChat({ history: sanitizedHistory });
      return chat.sendMessageStream(userParts);
    };

    let streamResult;
    try {
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("503 primary model timeout")), 4500)
      );
      streamResult = await Promise.race([
        openStreamForModel("gemini-4-hydrogen"),
        timeoutPromise,
      ]);
    } catch (primaryErr) {
      if (!isTransientError(primaryErr)) throw primaryErr;
      streamResult = await openStreamForModel("gemini-3.8-flash");
    }

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of streamResult.stream) {
            const text = chunk.text();
            if (text) {
              controller.enqueue(encoder.encode(text));
            }
          }
          controller.close();
        } catch (streamErr) {
          controller.error(streamErr);
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-PII-Redacted-Count": String(totalRedacted),
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to generate response from CureAidAI.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
