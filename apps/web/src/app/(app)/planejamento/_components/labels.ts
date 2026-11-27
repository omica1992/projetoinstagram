export const PLAN_STATUS: Record<string, { label: string; tone: "gray" | "blue" | "amber" | "green" }> = {
  DRAFT: { label: "Rascunho", tone: "gray" },
  GENERATING: { label: "IA gerando…", tone: "blue" },
  IN_REVIEW: { label: "Em revisão", tone: "amber" },
  APPROVED: { label: "Aprovado", tone: "green" },
  ARCHIVED: { label: "Arquivado", tone: "gray" },
};

export const FORMAT_STYLE: Record<string, string> = {
  FEED: "bg-sky-100 text-sky-800",
  CAROUSEL: "bg-violet-100 text-violet-800",
  REELS: "bg-pink-100 text-pink-800",
  STORIES: "bg-amber-100 text-amber-800",
  PHOTO: "bg-emerald-100 text-emerald-800",
};
