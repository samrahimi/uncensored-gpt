/**
 * The "radiologist" itself: prompt, request assembly and report parsing.
 * Kept free of React so it can be reused (e.g. from a mask or a server route).
 */
import {
  getClientApi,
  MultimodalContent,
  RequestMessage,
} from "@/app/client/api";
import { ServiceProvider } from "@/app/constant";
import { compressImage } from "@/app/utils/chat";
import type {
  ConsultMessage,
  DentalFinding,
  DentalReport,
  Severity,
  Study,
  ToothNotation,
} from "./types";

// X-rays need far more detail than chat snapshots (the chat uploader caps at
// 256KB); ~1.5MB of base64 JPEG keeps fine trabecular / PDL detail.
const MODEL_IMAGE_BUDGET = 1_500_000;
const MAX_OUTPUT_TOKENS = 16000;

export const REPORT_TAG = "structured_report";

// Preferred vision models, most capable first. The first one the user has
// available becomes the default reader.
export const PREFERRED_MODELS = [
  "claude-opus-5",
  "claude-opus-5-5",
  "claude-sonnet-5",
  "gpt-4o",
  "gemini-1.5-pro-latest",
  "claude-3-5-sonnet-20240620",
];

const NOTATION_HINT: Record<ToothNotation, string> = {
  universal:
    "Universal numbering (permanent 1-32 starting at the upper right third molar; primary teeth A-T)",
  fdi: "FDI two-digit notation (11-48 permanent, 51-85 primary)",
};

export function buildSystemPrompt(notation: ToothNotation) {
  return `You are a senior oral and maxillofacial radiologist reading dental radiographs for a colleague or a patient. You have read tens of thousands of bitewings, periapicals, panoramics, occlusals, cephalometric films and CBCT slices.

How you read:
- Identify the projection first (bitewing, periapical, panoramic, occlusal, cephalometric, CBCT slice, clinical photo, or not a radiograph) and judge diagnostic quality: exposure, contrast, positioning, cone cuts, overlap, motion, ghost images.
- Work systematically: dentition and tooth count, restorations and prostheses, caries (interproximal, occlusal, recurrent, root), periapical status, periodontium and bone levels (crest-to-CEJ distance, horizontal vs vertical loss, furcations, calculus), root canal treatment quality (length, density, voids), implants (osseointegration, marginal bone), developmental anomalies, impactions, third molars, and everything outside the teeth: sinuses, TMJ/condyles, mandibular canal, soft-tissue calcifications, cysts and lesions.
- Refer to teeth using ${NOTATION_HINT[notation]}. Remember radiographs are viewed as if facing the patient: the patient's right is on the viewer's left unless markers say otherwise.
- Be concrete and direct, the way a good radiologist dictates. Give your honest read with a calibrated confidence rather than burying it under hedges. If something cannot be judged from the image (e.g. clinical mobility, pulp vitality), say what would settle it.
- Never invent findings to fill a template. A clean film gets a short report.
- If the image is not a dental radiograph, say so plainly and describe what you can.

Output format for the first read:
1. A dictated report in Markdown with these sections: "## Technique & quality", "## Findings", "## Impression", "## Recommendations". Use short paragraphs and bullet lists; cite tooth numbers in bold (e.g. **#19**).
2. Then, at the very end, a machine-readable summary wrapped exactly like this:
<${REPORT_TAG}>
{
  "modality": "bitewing | periapical | panoramic | occlusal | cephalometric | cbct | photo | other",
  "quality": "one short phrase on diagnostic quality",
  "findings": [
    {
      "image": 1,
      "tooth": "tooth number(s) or region, e.g. \\"#30\\", \\"#18-#20\\", \\"left maxillary sinus\\"",
      "category": "caries | periapical | periodontal | restoration | endodontic | implant | anomaly | impaction | pathology | anatomy | other",
      "title": "few-word label",
      "detail": "one or two sentences",
      "severity": "urgent | attention | monitor | normal",
      "confidence": "high | moderate | low",
      "location": { "x": 0.0, "y": 0.0 }
    }
  ],
  "impression": "one or two sentence bottom line",
  "recommendations": ["short actionable item", "..."]
}
</${REPORT_TAG}>

"image" is the 1-based index of the film the finding is on. "location" is the approximate centre of the finding as fractions of that image's width (x, from the left edge) and height (y, from the top edge); omit it if the finding is not localised. Severity: urgent = needs prompt treatment (abscess, deep caries near pulp, fracture, suspicious lesion); attention = should be treated or worked up at the next visit; monitor = watch over time; normal = noteworthy but benign.

For follow-up questions, answer conversationally in Markdown and do not repeat the summary block. Only if the discussion genuinely changes your read, end your answer with a complete revised <${REPORT_TAG}> block.`;
}

function describeContext(study: Study) {
  const { age, complaint, history, filmHint } = study.context;
  const lines = [
    age && `Patient age: ${age}`,
    complaint && `Chief complaint / reason for films: ${complaint}`,
    history && `Relevant history: ${history}`,
    filmHint && filmHint !== "auto" && `Films submitted as: ${filmHint}`,
  ].filter(Boolean);

  const count = study.images.length;
  return [
    `Please read ${
      count === 1
        ? "this radiograph"
        : `these ${count} radiographs (numbered 1-${count} in the order attached)`
    }.`,
    lines.length
      ? `\n${lines.join("\n")}`
      : "No clinical history was provided.",
  ].join("\n");
}

const modelImageCache: Record<string, string> = {};

/** Re-encode a stored image as a JPEG data URL sized for vision models. */
export async function toModelImage(url: string): Promise<string> {
  if (modelImageCache[url]) return modelImageCache[url];
  const blob = await fetch(url).then((res) => res.blob());
  const dataUrl = await compressImage(blob, MODEL_IMAGE_BUDGET);
  modelImageCache[url] = dataUrl;
  return dataUrl;
}

export async function buildMessages(
  study: Study,
  notation: ToothNotation,
): Promise<RequestMessage[]> {
  const images: MultimodalContent[] = await Promise.all(
    study.images.map(async (img) => ({
      type: "image_url" as const,
      image_url: { url: await toModelImage(img.url) },
    })),
  );

  return [
    { role: "system", content: buildSystemPrompt(notation) },
    {
      role: "user",
      content: [...images, { type: "text", text: describeContext(study) }],
    },
    ...study.messages
      .filter((m) => !m.error && m.content)
      .map((m) => ({ role: m.role, content: m.content })),
  ];
}

export interface ReadCallbacks {
  onUpdate: (text: string) => void;
  onFinish: (text: string) => void;
  onError: (err: Error) => void;
  onController?: (controller: AbortController) => void;
}

/**
 * Send the study to the model. The first call (no messages yet) produces the
 * initial read; later calls answer the latest user question in `study.messages`.
 */
export async function consultRadiologist(
  study: Study,
  notation: ToothNotation,
  callbacks: ReadCallbacks,
) {
  let messages: RequestMessage[];
  try {
    messages = await buildMessages(study, notation);
  } catch (e) {
    callbacks.onError(new Error("Could not load the radiograph image(s)."));
    return;
  }

  const api = getClientApi(study.providerName as ServiceProvider);
  return api.llm.chat({
    messages,
    config: {
      model: study.model,
      providerName: study.providerName,
      stream: true,
      max_tokens: MAX_OUTPUT_TOKENS,
    },
    onUpdate: (text) => callbacks.onUpdate(text),
    onFinish: (text) => callbacks.onFinish(text),
    onError: (err) => callbacks.onError(err),
    onController: callbacks.onController,
  });
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const OPEN_TAG = `<${REPORT_TAG}>`;
const CLOSE_TAG = `</${REPORT_TAG}>`;

/** The prose part of a response, with the machine-readable block hidden (also mid-stream). */
export function stripReportBlock(text: string) {
  const start = text.indexOf(OPEN_TAG);
  if (start >= 0) return text.slice(0, start).trimEnd();
  // hide a partially streamed opening tag, e.g. "<structured_rep"
  const partial = text.lastIndexOf("<");
  if (partial >= 0 && OPEN_TAG.startsWith(text.slice(partial))) {
    return text.slice(0, partial).trimEnd();
  }
  return text;
}

const SEVERITIES: Severity[] = ["urgent", "attention", "monitor", "normal"];

function clamp01(n: unknown) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : undefined;
}

function normalizeFinding(raw: any, index: number): DentalFinding {
  const x = clamp01(raw?.location?.x);
  const y = clamp01(raw?.location?.y);
  return {
    id: index + 1,
    image: Math.max(1, Number(raw?.image) || 1),
    tooth: String(raw?.tooth ?? "").trim(),
    category: String(raw?.category ?? "other").toLowerCase(),
    title: String(raw?.title ?? "Finding"),
    detail: String(raw?.detail ?? ""),
    severity: SEVERITIES.includes(raw?.severity) ? raw.severity : "monitor",
    confidence: ["high", "moderate", "low"].includes(raw?.confidence)
      ? raw.confidence
      : "moderate",
    location: x !== undefined && y !== undefined ? { x, y } : undefined,
  };
}

/** Extract the structured report from a response; undefined if absent or malformed. */
export function parseReport(text: string): DentalReport | undefined {
  const start = text.lastIndexOf(OPEN_TAG);
  const end = text.lastIndexOf(CLOSE_TAG);
  if (start < 0 || end < start) return undefined;

  const body = text
    .slice(start + OPEN_TAG.length, end)
    .replace(/^\s*```(?:json)?/, "")
    .replace(/```\s*$/, "");

  try {
    const raw = JSON.parse(body);
    const findings: DentalFinding[] = (
      Array.isArray(raw.findings) ? raw.findings : []
    ).map(normalizeFinding);
    // most severe first, keeping the model's order within a severity
    findings.sort(
      (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity),
    );
    findings.forEach((f, i) => (f.id = i + 1));

    return {
      modality: String(raw.modality ?? "other"),
      quality: String(raw.quality ?? ""),
      findings,
      impression: String(raw.impression ?? ""),
      recommendations: Array.isArray(raw.recommendations)
        ? raw.recommendations.map(String)
        : [],
    };
  } catch (e) {
    console.warn("[Dental] could not parse structured report", e);
    return undefined;
  }
}

/** The newest structured report found in the conversation. */
export function latestReport(messages: ConsultMessage[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || m.streaming) continue;
    const report = parseReport(m.content);
    if (report) return report;
  }
  return undefined;
}
