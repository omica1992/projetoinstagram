import type { PlanConfig } from "@mibia/core/planning-base";
import type { Design } from "./design";

export type ContentStatus = "IDEA" | "COPY" | "DESIGN" | "VALIDATION" | "APPROVED" | "TO_SCHEDULE" | "DONE" | "ARCHIVED";
export type Format = "FEED" | "CAROUSEL" | "REELS" | "STORIES" | "PHOTO";
export type Funnel = "TOP" | "MIDDLE" | "BOTTOM";

export interface Profile {
  businessDescription?: string; productsServices?: string; differentiators?: string; region?: string; website?: string;
  marketingGoals?: string; positioning?: string; targetAudience?: string; personas?: string; toneOfVoice?: string; language?: string;
  recommendedWords?: string[]; forbiddenWords?: string[]; communicationRestrictions?: string; objections?: string;
  currentOffers?: string; mainCompetitors?: string;
}
export interface BrandColor { name: string; hex: string; role: "primary" | "secondary" | "accent" | "neutral" }
export interface Brand {
  colors?: BrandColor[]; primaryFont?: string; secondaryFont?: string; typographyNotes?: string; graphicStyle?: string; textures?: string;
  logoUsage?: string; photographicStyle?: string; visualGuidelines?: string; manualFileId?: string; extractedAt?: string;
}

export interface Client {
  id: string; name: string; segment?: string; status: "ACTIVE" | "PAUSED" | "ARCHIVED"; contractedPostsPerMonth?: number | null;
  profile?: Profile; brand?: Brand; imageFolders?: string[]; avatarUrl?: string | null; avatarAssetId?: string | null; profileSuggestion?: import("./ai").ProfileSuggestion | null; driveFolder?: { id: string; name: string; url: string } | null; canvaBrandKit?: { id: string; name: string } | null; createdAt: string; updatedAt?: string;
}

export type FileKind = "IMAGE" | "VIDEO" | "LOGO" | "GRAPHIC_ELEMENT" | "TEXTURE" | "ICON" | "FRAME" | "TEMPLATE" | "FONT" | "APPROVED_DESIGN" | "REJECTED_DESIGN" | "DOCUMENT" | "BRAND_MANUAL";
export interface ClientFile {
  id: string; kind: FileKind; title: string; assetId: string; url: string; mimeType: string; size: number;
  width?: number; height?: number; tags?: string[]; aiTags?: string[]; aiDescription?: string;
  aiStatus: "PENDING" | "DONE" | "ERROR" | "SKIPPED"; favorite?: boolean; folder?: string;
  summary?: string; keyFacts?: string[]; hasText?: boolean;
  /** Foto de banco externo (Unsplash): crédito do fotógrafo, obrigatório ao publicar */
  credit?: { source: "UNSPLASH"; author: string; authorUrl?: string; pageUrl?: string; photoId: string } | null;
  /** Fontes: família, peso e estilo lidos do arquivo (editáveis). */
  fontFamily?: string; fontWeight?: number; fontStyle?: "normal" | "italic";
  /** Importada do Google Drive: o original em alta fica lá. */
  driveFileId?: string; driveUrl?: string; createdAt: string; createdBy?: string | null;
}
export interface Reference {
  id: string; type: "IMAGE" | "VIDEO" | "POST_LINK" | "DESIGN" | "COPY" | "CAMPAIGN"; title: string; url?: string; fileUrl?: string; fileMime?: string; fileAssetId?: string; fileName?: string;
  content?: string; theme?: string; format?: string; style?: string; notes?: string; createdAt: string; updatedAt?: string;
}
export interface Preference { id: string; category: string; statement: string; source: "FEEDBACK" | "MANUAL" | "AUDIT"; weight: number; active: boolean; createdAt: string }

export interface PlanEvent { date: string; title: string; relevance?: string }
export interface Strategy {
  objectives?: { goal: string; metric: string }[]; positioningFocus?: string; keyMessages?: string[]; pillars?: { name: string; description: string }[];
  review?: { score: number; summary: string; issues?: { item: number; severity: string; problem: string; fix: string }[] };
}
export interface Plan {
  id: string; clientId: string; year: number; month: number; status: "DRAFT" | "GENERATING" | "IN_REVIEW" | "APPROVED";
  config: PlanConfig; strategy?: Strategy | null; events?: PlanEvent[]; generationError?: string | null;
  createdAt: string; approvedAt?: string | null; approvedBy?: string | null;
  /** Retornos do cliente pelo portal (aprovar ou pedir ajustes no planejamento). */
  clientFeedback?: { at: string; by: string | null; decision: "APPROVED" | "CHANGES"; note?: string }[];
}

export interface ContentBody { audience?: string; hook?: string; approach?: string; centralMessage?: string; cta?: string; rationale?: string; outline?: string[]; caption?: string }
export interface Copy {
  headline?: string; artText?: string; caption?: string; cta?: string; hashtags?: string[];
  slides?: { title: string; text: string; visual?: string }[];
  script?: { hook: string; duration?: number; narration?: string; scenes: { seconds: number; narration: string; visual: string; onScreenText?: string }[]; audio?: string; recordingTips?: string[] };
  stories?: { text: string; media?: string; interaction?: string }[];
  imageIds?: string[];
}
export interface Version { n: number; at: string; by: string | null; source: "AI" | "HUMAN"; note: string; snapshot: { title: string; body: ContentBody; copy?: Copy } }
export interface Comment { id: string; at: string; by: string | null; text: string }
export interface Approval { at: string; by: string | null; decision: "APPROVED" | "REJECTED"; reason?: string; note?: string; byClient?: boolean; version?: number; target?: "COPY" | "DESIGN" }

export interface Content {
  id: string; clientId: string; planId?: string | null; status: ContentStatus; title: string; theme?: string; date?: string | null;
  format: Format; objective?: string; funnelStage?: Funnel; contentType?: string; priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  assigneeId?: string | null; body: ContentBody; copy?: Copy | null; review?: { score: number; approved: boolean; issues: { severity: string; field: string; problem: string; fix: string }[]; at: string; appliedAt?: string; firstScore?: number; rounds?: number } | null;
  archivedAt?: string | null; archivedFrom?: ContentStatus | null;
  designs?: Design[] | null; designAt?: string | null;
  /** Comentários por imagem enviados ao Claude (pedido de ajuste e resultado) */
  designNotes?: { id: string; at: string; by: string | null; piece: number | null; text: string; status: "running" | "done" | "error"; result?: string }[] | null;
  /** Conceito de direção de arte do último design (estilo, ideia) — usado para variar entre posts */
  designConcept?: { style: string; idea: string } | null;
  /** Design criado no Canva a partir deste post (link de edição) */
  canva?: { designId: string; url: string; at: string; by: string | null; brandKitId?: string | null; photos?: { id: string; author: string; authorUrl?: string; pageUrl?: string; description?: string }[] } | null; designReview?: { score: number; summary: string; firstScore?: number; rounds?: number; issues?: string[] } | null; designHistory?: { at: string; note: string; designs: Design[] }[] | null; publishedAt?: string | null; publishedUrl?: string | null;
  versions?: Version[]; comments?: Comment[]; approvals?: Approval[]; position?: number; createdAt: string; updatedAt?: string;
}

export interface SkillVersion {
  version: number; status: "DRAFT" | "PUBLISHED" | "RETIRED"; note: string; at: string; by?: string | null;
  description: string; expertise: string; requiredContext: string[]; methodology: string; qualityCriteria: string[];
  constraints: string[]; outputFormat: string; examples: string; validationRules: string[]; allowedTools: string[]; modelTier: "ADVANCED" | "STANDARD" | "FAST";
}
export interface Skill { id: string; slug: string; name: string; group: "STRATEGY" | "CREATION" | "VISUAL" | "QUALITY"; active: boolean; activeVersion: number; versions: SkillVersion[] }

export interface AuditEntry { id: string; at: string; by: string | null; action: string; entity: string; entityId?: string; clientId?: string; summary: string }
