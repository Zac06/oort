export type ZoomMode = "auto" | "actual" | "page-fit" | "page-width" | "manual";
export type FontKey = "helvetica" | "times" | "courier";
export type ToolMode = "select" | "highlight" | "draw" | "comment";

export interface AnnotationBase {
  id: string;
  page: number; // 0-based page index
  x: number; // normalized 0..1, left edge
  y: number; // normalized 0..1, top edge
  w: number;
  h: number;
}

export interface TextAnn extends AnnotationBase {
  type: "text";
  text: string;
  font: FontKey;
  size: number; // points
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
}

export interface HighlightAnn extends AnnotationBase {
  type: "highlight";
  color: string;
}

export interface InkAnn extends AnnotationBase {
  type: "ink";
  points: { x: number; y: number }[]; // normalized to the page
  color: string;
  width: number; // points
}

export interface CommentAnn extends AnnotationBase {
  type: "comment";
  text: string;
  color: string;
}

export interface ImageAnn extends AnnotationBase {
  type: "image";
  kind: "image" | "signature";
  dataUrl: string;
}

export interface LatexAnn extends AnnotationBase {
  type: "latex";
  latex: string;
  svg: string; // MathJax SVG with width/height in ex
  size: number; // points
}

export type Annotation = TextAnn | HighlightAnn | InkAnn | CommentAnn | ImageAnn | LatexAnn;
export type AnnotationType = Annotation["type"];

export interface PageSize {
  w: number; // unrotated width in points
  h: number; // unrotated height in points
  rot: number; // 0 | 90 | 180 | 270
}

export interface Bookmark {
  title: string;
  page: number | null; // 0-based destination page
  children: Bookmark[];
}

export interface TextItemRect {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Cumulative glyph widths as a fraction of `w`, matching the pdf.js text layer's horizontal scale. */
  offsets?: number[];
}

export interface PageText {
  text: string;
  items: TextItemRect[];
}

export type UpdateMode = "manual" | "check" | "auto";
export type ThemeMode = "light" | "dark" | "system";
export type CliBackendId = "opencode" | "agy" | "codex" | "claude";

export interface AiConfig {
  backend: "api" | CliBackendId;
  apiProvider: "openai" | "anthropic";
  openai: { baseUrl: string; apiKey: string; model: string; reasoning: string };
  anthropic: { apiKey: string; model: string; reasoning: string };
  cli: Record<CliBackendId, { model: string; effort: string }>;
}

export interface SavedSignature {
  id: string;
  dataUrl: string;
}

export interface RecentFile {
  path: string;
  name: string;
}

export interface SpeechSettings {
  model: string;
  language: string;
  translate: boolean;
}

export interface Settings {
  theme: ThemeMode;
  accent: string;
  defaultZoom: ZoomMode;
  leftPanelWidth: number;
  rightPanelWidth: number;
  updateMode: UpdateMode;
  highlightLast: string;
  highlightRecent: string[];
  recentFiles: RecentFile[];
  speech: SpeechSettings;
  inkColor: string;
  inkWidth: number;
  signatures: SavedSignature[];
  ai: AiConfig;
}

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  attachments?: string[]; // names of documents included with this message
  error?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  messages: ChatMessage[];
}

export const PANEL_LIMITS = {
  left: { min: 180, max: 520 },
  right: { min: 260, max: 900 },
} as const;

export const HIGHLIGHT_PALETTE = [
  { name: "Sun", value: "#FFE066" },
  { name: "Lime", value: "#B8F27C" },
  { name: "Aqua", value: "#7FE3EA" },
  { name: "Sky", value: "#9CC9FF" },
  { name: "Rose", value: "#FFB3C7" },
  { name: "Peach", value: "#FFC28F" },
];

export const ACCENT_PRESETS = [
  { name: "Comet", value: "#2F5BE0" },
  { name: "Tidal", value: "#0E8C8B" },
  { name: "Moss", value: "#4C7A34" },
  { name: "Plum", value: "#7A4BC2" },
  { name: "Ember", value: "#C4502A" },
  { name: "Graphite", value: "#4A5160" },
];

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  accent: "#2F5BE0",
  defaultZoom: "auto",
  leftPanelWidth: 212,
  rightPanelWidth: 380,
  updateMode: "check",
  highlightLast: "#FFE066",
  highlightRecent: [],
  recentFiles: [],
  speech: { model: "base-q5_1", language: "auto", translate: false },
  inkColor: "#1B1F26",
  inkWidth: 2,
  signatures: [],
  ai: {
    backend: "api",
    apiProvider: "openai",
    openai: { baseUrl: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini", reasoning: "off" },
    anthropic: { apiKey: "", model: "claude-sonnet-4-5", reasoning: "off" },
    cli: {
      opencode: { model: "", effort: "" },
      agy: { model: "", effort: "" },
      codex: { model: "", effort: "" },
      claude: { model: "", effort: "" },
    },
  },
};
