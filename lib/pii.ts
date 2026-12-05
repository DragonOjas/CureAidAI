export interface PIIRedactionResult {
  sanitizedText: string;
  redactionCount: number;
  redactedTypes: string[];
}

/**
 * Redacts Personal Identifiable Information (PII) such as emails,
 * phone numbers, national IDs, street addresses, and names from user input
 * before sending prompts to the Gemini API.
 */
export function redactPII(input: string): PIIRedactionResult {
  if (!input) {
    return { sanitizedText: "", redactionCount: 0, redactedTypes: [] };
  }

  let sanitizedText = input;
  let redactionCount = 0;
  const redactedTypes = new Set<string>();

  const applyRedaction = (
    pattern: RegExp,
    replacement: string | ((match: string, ...groups: string[]) => string),
    label: string
  ) => {
    sanitizedText = sanitizedText.replace(pattern, (...args) => {
      redactionCount += 1;
      redactedTypes.add(label);
      if (typeof replacement === "function") {
        return replacement(args[0], ...args.slice(1, -2));
      }
      return replacement;
    });
  };

  // 1. Email addresses
  applyRedaction(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[REDACTED_EMAIL]",
    "email"
  );

  // 2. Phone numbers (international, US, Indian +91 / 10-digit mobile numbers)
  applyRedaction(
    /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\b[6-9]\d{9}\b|\b\d{5}[\s.-]\d{5}\b)/g,
    "[REDACTED_PHONE]",
    "phone"
  );

  // 3. National IDs (SSN / Aadhaar-style 12-digit grouped numbers / Passport-like IDs)
  applyRedaction(
    /\b\d{3}-\d{2}-\d{4}\b|\b\d{4}\s\d{4}\s\d{4}\b/g,
    "[REDACTED_ID]",
    "id"
  );

  // 4. Street & residential addresses
  applyRedaction(
    /\b\d{1,5}\s+[A-Za-z0-9.\s]{2,40}\s(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Nagar|Colony|Marg|Sector)\b\.?(?:\s*,?\s*[A-Za-z\s]{2,25}(?:\s+\d{5,6})?)?/gi,
    "[REDACTED_ADDRESS]",
    "address"
  );

  // 5. Contextual names (e.g., "My name is John Doe", "Patient: Jane Smith")
  applyRedaction(
    /\b(My name is|my name is|I am|i am|I'm|i'm|Patient(?:\s+Name)?\s*:|patient(?:\s+name)?\s*:|Name\s*:|name\s*:)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\b/g,
    (_match, prefix: string) => `${prefix} [REDACTED_NAME]`,
    "name"
  );

  // 6. Titled names (e.g., "Mr. John Doe", "Mrs. Priya Nair", "Ms. Anita", "Dr. Mehta")
  applyRedaction(
    /\b(Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\b/g,
    (_match, title: string) => `${title} [REDACTED_NAME]`,
    "name"
  );

  return {
    sanitizedText,
    redactionCount,
    redactedTypes: Array.from(redactedTypes),
  };
}
