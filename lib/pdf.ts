"use client";

export interface ExtractedPdfResult {
  text: string;
  pageCount: number;
}

/**
 * Extracts plain text from a client-side PDF File using pdfjs-dist.
 */
export async function extractPdfText(file: File): Promise<ExtractedPdfResult> {
  const pdfjs = await import("pdfjs-dist");

  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .filter(Boolean);
    pageTexts.push(`[Page ${pageNum}]\n${strings.join(" ")}`);
  }

  return {
    text: pageTexts.join("\n\n").trim(),
    pageCount: pdf.numPages,
  };
}
