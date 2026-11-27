import type { Permission } from "@mibia/core";

/** Menu principal — seção 2 da especificação. `phase` indica quando o módulo é entregue. */
export const NAV_ITEMS: { href: string; label: string; icon: string; permission: Permission; phase: number }[] = [
  { href: "/", label: "Dashboard", icon: "LayoutDashboard", permission: "content.read", phase: 1 },
  { href: "/clientes", label: "Clientes", icon: "Users", permission: "client.read", phase: 1 },
  { href: "/planejamento", label: "Planejamento", icon: "CalendarDays", permission: "plan.read", phase: 1 },
  { href: "/producao", label: "Produção", icon: "KanbanSquare", permission: "content.read", phase: 1 },
  { href: "/videos", label: "Editor de vídeos", icon: "Clapperboard", permission: "video.write", phase: 2 },
  { href: "/tendencias", label: "Tendências", icon: "TrendingUp", permission: "plan.read", phase: 3 },
  { href: "/agendador", label: "Agendador", icon: "Send", permission: "schedule.write", phase: 4 },
  { href: "/relatorios", label: "Relatórios", icon: "BarChart3", permission: "report.read", phase: 4 },
  { href: "/skills", label: "Skills e agentes", icon: "Sparkles", permission: "skill.read", phase: 1 },
  { href: "/conector", label: "Conector do Claude", icon: "Plug", permission: "ai.use", phase: 1 },
  { href: "/configuracoes", label: "Configurações", icon: "Settings", permission: "ai.settings", phase: 1 },
];
