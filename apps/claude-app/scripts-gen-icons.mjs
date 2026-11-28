// Gera src/lib/icons.ts com uma seleção de ícones do Lucide (ISC) para o editor de design.
import fs from "node:fs";
const pick = {
  "heart": "coração", "star": "estrela", "check": "check", "check-circle": "check círculo", "x": "x fechar", "plus": "mais", "minus": "menos",
  "arrow-right": "seta direita", "arrow-left": "seta esquerda", "arrow-up-right": "seta diagonal", "chevron-right": "avançar", "move-right": "deslizar",
  "calendar": "calendário agenda", "calendar-check": "agenda confirmada", "clock": "relógio horário", "alarm-clock": "despertador",
  "phone": "telefone", "message-circle": "mensagem conversa", "mail": "email", "send": "enviar", "map-pin": "localização endereço", "instagram": "instagram",
  "whatsapp": "whatsapp", "users": "equipe pessoas", "user": "pessoa", "user-check": "cliente atendido", "smile": "sorriso", "thumbs-up": "curtir",
  "scissors": "tesoura salão corte", "sparkles": "brilho beleza", "gem": "joia premium", "crown": "coroa", "flower-2": "flor", "leaf": "folha natural",
  "sun": "sol", "moon": "lua", "droplet": "gota", "flame": "fogo", "zap": "raio energia", "gift": "presente", "tag": "etiqueta preço", "percent": "desconto",
  "shopping-bag": "sacola compra", "shopping-cart": "carrinho", "credit-card": "cartão pagamento", "wallet": "carteira", "banknote": "dinheiro", "coins": "moedas",
  "piggy-bank": "cofrinho economia", "trending-up": "crescimento", "trending-down": "queda", "chart-line": "gráfico linha", "chart-column": "gráfico barras",
  "chart-pie": "gráfico pizza", "target": "meta alvo", "trophy": "troféu", "award": "prêmio", "badge-check": "selo verificado", "shield-check": "segurança",
  "lightbulb": "ideia", "book-open": "aprender guia", "graduation-cap": "curso", "clipboard-list": "checklist lista", "list-checks": "lista tarefas",
  "file-text": "documento", "pencil": "editar", "settings": "configurações", "briefcase": "negócio", "building-2": "empresa", "store": "loja",
  "house": "casa", "car": "carro", "plane": "viagem", "camera": "câmera foto", "image": "imagem", "video": "vídeo", "mic": "microfone", "music": "música",
  "megaphone": "anúncio", "bell": "notificação", "info": "informação", "circle-help": "dúvida pergunta", "triangle-alert": "atenção alerta", "lock": "cadeado",
  "search": "busca", "eye": "olho visão", "hand-heart": "cuidado", "handshake": "parceria", "baby": "bebê", "dog": "pet cachorro", "cat": "gato",
  "coffee": "café", "utensils": "restaurante", "cake": "bolo", "pill": "remédio", "stethoscope": "saúde médico", "activity": "atividade",
  "dumbbell": "academia", "bike": "bicicleta", "quote": "citação aspas", "hash": "hashtag", "at-sign": "arroba", "globe": "site web", "link": "link",
  "rocket": "lançamento", "party-popper": "festa celebração", "sparkle": "brilho", "wand-sparkles": "mágica", "palette": "cores design", "brush": "pincel",
};
const out = {};
for (const [name, label] of Object.entries(pick)) {
  const f = `node_modules/lucide-static/icons/${name}.svg`;
  if (!fs.existsSync(f)) { console.warn("sem ícone:", name); continue; }
  const svg = fs.readFileSync(f, "utf8");
  const inner = svg.slice(svg.indexOf(">", svg.indexOf("<svg")) + 1, svg.lastIndexOf("</svg>")).replace(/\s+/g, " ").trim();
  out[name] = { label, svg: inner };
}
fs.writeFileSync("src/lib/icons.ts", `/** Ícones do Lucide (https://lucide.dev, licença ISC) — gerado por scripts-gen-icons.mjs. */\nexport const ICONS: Record<string, { label: string; svg: string }> = ${JSON.stringify(out)};\n`);
console.log(Object.keys(out).length, "ícones,", fs.statSync("src/lib/icons.ts").size, "bytes");
