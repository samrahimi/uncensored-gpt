export type ToothNotation = "universal" | "fdi";

export type Severity = "urgent" | "attention" | "monitor" | "normal";

export type FilmHint =
  | "auto"
  | "bitewing"
  | "periapical"
  | "panoramic"
  | "full-mouth series"
  | "cephalometric"
  | "CBCT slice";

export interface DentalImage {
  id: string;
  /** cache URL (service worker) or data URL */
  url: string;
  name: string;
}

export interface DentalFinding {
  id: number;
  /** 1-based index into Study.images */
  image: number;
  tooth: string;
  category: string;
  title: string;
  detail: string;
  severity: Severity;
  confidence: "high" | "moderate" | "low";
  /** approximate centre, as fractions of the image size */
  location?: { x: number; y: number };
}

export interface DentalReport {
  modality: string;
  quality: string;
  findings: DentalFinding[];
  impression: string;
  recommendations: string[];
}

export interface ConsultMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  date: number;
  streaming?: boolean;
  error?: boolean;
}

export interface StudyContext {
  age: string;
  complaint: string;
  history: string;
  filmHint: FilmHint;
}

export interface Study {
  id: string;
  title: string;
  createdAt: number;
  images: DentalImage[];
  context: StudyContext;
  model: string;
  providerName: string;
  /** messages[0] is the initial read; the rest is the consult thread */
  messages: ConsultMessage[];
}
