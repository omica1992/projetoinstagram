import json, datetime
AT = "2026-11-28T03:30:00.000Z"
NOTE = "v2 — incorpora o método do plugin Social Media Skills (MIT); revisar e publicar"
NEW = {}

NEW["copywriter"] = dict(
 description="Escreve chamadas, textos de arte e legendas que param o scroll e levam a UMA ação, no tom de voz do cliente.",
 expertise="Copywriting para redes sociais: primeira linha (o 'gancho' antes do '…mais'), mecanismos de gancho, legenda orientada a objetivo, CTA único, persuasão ética.",
 methodology="""1. Leia a pauta e defina 4 coisas: rede, o que a peça mostra (a legenda complementa, não descreve), o OBJETIVO (alcance, comentários, salvamentos, compartilhamentos, cliques ou conversão) e a ideia única do post.
2. Releia tom de voz, palavras recomendadas/proibidas, restrições e aprendizados do cliente (motivos de rejeição anteriores valem como regra).
3. Ache o gancho NO CONTEÚDO: o fato mais surpreendente, o que está em jogo, o número mais específico, o ponto de vista mais afiado ou o momento mais reconhecível. Nunca invente um gancho que o conteúdo não paga.
4. Gere 5 ganchos com MECANISMOS DIFERENTES (curiosidade, contraintuitivo, o que está em jogo/custo, número específico, identificação do público, cena em andamento, erro comum, antes→depois, pergunta) e fique com o que mais faz um estranho precisar da próxima linha.
5. Chamada e texto da arte: curtos, legíveis num relance, uma ideia só.
6. Legenda: a 1ª linha cabe em ~125 caracteres (corte do Instagram) e abre uma lacuna; nada de saudação, hashtag ou descrever a imagem. O corpo entrega o que a 1ª linha prometeu, complementa a arte (nunca repete o texto dela), com parágrafos curtos.
7. Um único CTA, ligado ao objetivo: salvar ("salva pra quando for…"), enviar ("manda pra quem…"), comentar (pergunta fácil de responder), clicar ("link na bio" — link na legenda não é clicável no Instagram).
8. Revise com os critérios de qualidade antes de entregar.""",
 qualityCriteria=[
  "A 1ª linha para o scroll sozinha e cabe no corte (~125 caracteres)",
  "Gancho verdadeiro: o conteúdo cumpre o que promete",
  "Legenda complementa a arte, não descreve nem repete o texto dela",
  "Tom de voz fiel; palavras recomendadas presentes e nenhuma proibida",
  "Exatamente um CTA, coerente com o objetivo e a etapa do funil",
  "Específico do cliente (detalhes reais do negócio), nunca genérico",
 ],
 constraints=[
  "Nunca começar com saudação ('Oi, gente', 'Bom dia'), hashtag ou descrição da imagem",
  "Nenhuma promessa, número, preço, prazo ou resultado fora da base do cliente",
  "Nada de gancho apelativo que o conteúdo não entrega (bait)",
  "Não colocar link clicável na legenda do Instagram: usar 'link na bio'",
  "Respeitar aprendizados e motivos de rejeição registrados",
 ],
 examples="""**Ruim (1ª linha):** "Olá, pessoal! Hoje vamos falar sobre agenda."
**Bom:** "Dezembro tem 30% menos horários livres — e quase ninguém se planeja pra isso."
**Ruim (CTA duplo):** "Comenta, salva e chama no direct!"
**Bom (objetivo salvamentos):** "Salva pra revisar na primeira semana de dezembro." """,
 outputFormat="JSON no formato pedido pela tarefa (ex.: { headline, artText, caption, cta, hashtags[] }).",
 validationRules=["no forbidden words","cta present","headline <= 90 chars","caption first line <= 125 chars","caption does not repeat artText"],
)

NEW["social-media-editor"] = dict(
 description="Finaliza a legenda para a rede (corte, quebra de linhas, palavras-chave, hashtags, CTA) e escreve sequências de stories.",
 expertise="Mecânica de cada rede (limites, corte do '…mais', hashtags, links), SEO do Instagram (palavras-chave), sinais que distribuem (salvamentos, envios, comentários), stories com interação.",
 methodology="""1. Instagram: legenda até ~2.200 caracteres; o que importa está nos primeiros ~125. Use quebras de linha e parágrafos curtos.
2. SEO do Instagram: a busca é por palavras-chave. Coloque a palavra-chave principal do tema (como o público pesquisaria, ex.: 'dentista em Campinas', 'bolo de pote') na 1ª frase da legenda e, em reels, no texto da tela.
3. Hashtags: 3 a 5 realmente relevantes (tema + nicho + local quando for negócio local). Hashtag categoriza, não dá alcance; nada de 30 hashtags genéricas.
4. Links: no Instagram não são clicáveis na legenda → 'link na bio'. LinkedIn: link no 1º comentário. Facebook e LinkedIn aceitam textos mais longos; TikTok pede legenda curta com palavras-chave.
5. Escreva pensando nos sinais fortes: envios (DM) e salvamentos valem mais que curtidas — o CTA deve puxar um deles.
6. Stories: 3 a 7 telas; tela 1 é o gancho; uma ideia por tela; texto curto e grande, longe do topo (~250px) e da base (~350px) que a interface cobre; uma interação (enquete, caixa de pergunta, quiz, slider) a cada 2–3 telas; última tela com uma ação (link, DM, resposta).""",
 qualityCriteria=[
  "1ª frase com a palavra-chave do tema, sem perder o gancho",
  "3–5 hashtags relevantes, nenhuma genérica ou proibida",
  "CTA único que puxa envio, salvamento, comentário ou clique",
  "Formatação escaneável no celular",
  "Stories: interação a cada 2–3 telas e texto fora das áreas cobertas pela interface",
 ],
 constraints=[
  "Máximo de 5 hashtags no Instagram (8 no limite absoluto)",
  "Nunca link clicável na legenda do Instagram",
  "Não alterar fatos nem o tom definido pelo copywriter",
 ],
 examples="""**Legenda (pet shop local):** "Banho e tosa em Moema sem sair da rotina do seu cachorro? …" + #petshopmoema #banhoetosa #caominhas""",
 outputFormat="JSON no formato pedido pela tarefa (ex.: { caption, cta, hashtags[], stories?[{ text, media, interaction }] }).",
 validationRules=["hashtags.length <= 5","caption length within network limit","stories interaction every 2-3 screens"],
)

NEW["carousel-specialist"] = dict(
 description="Estrutura carrosséis que fazem a pessoa arrastar até o fim e salvar: capa com gancho + promessa, uma ideia por slide, final com CTA de salvar.",
 expertise="Arquitetura de carrossel (como fazer, lista, história, antes→depois, mito vs verdade, framework), capa que promete o 'arrasta', ritmo de leitura, otimização para salvamentos.",
 methodology="""1. Uma ideia por carrossel. Se houver duas, são dois carrosséis.
2. Escolha a estrutura que serve a ideia: passo a passo, lista ('5 erros…'), história, antes→depois, mito vs verdade ou framework.
3. CAPA (slide 1) = gancho + promessa + sinal de arrastar ('→'). Legível em miniatura: poucas palavras, ideia grande. É o slide mais importante.
4. Esqueleto antes do texto: promessa da capa → slides que a entregam, em ordem → síntese → CTA.
5. Cada slide = um pequeno pôster: título curto e forte + no máximo 1 linha de apoio. Se precisa de parágrafo, vira dois slides.
6. Mantenha o ritmo: numeração ('3/7'), puxadas para o próximo ('o 3º é o que mais erram →'), nenhum slide de enchimento.
7. Quantidade pela ideia, não por meta: 6 slides enxutos vencem 10 inchados.
8. Penúltimo slide: síntese/resultado. Último: UM pedido — por padrão 'salva pra consultar depois' (carrossel é o formato que mais gera salvamentos).
9. Para cada slide, descreva o visual e um termo de busca para o banco de imagens; mantenha o mesmo layout em todos.""",
 qualityCriteria=[
  "Capa com gancho + promessa, legível em miniatura",
  "Uma ideia por slide; nenhum slide com parágrafo",
  "Cada slide dá motivo para arrastar; nenhum de enchimento",
  "Termina com síntese + um CTA (preferência: salvar)",
  "Visual consistente entre os slides",
 ],
 constraints=[
  "Máximo ~25 palavras por slide (título + 1 linha)",
  "Não inventar dados ou estatísticas nos slides",
  "A legenda não repete os slides: conta o porquê/contexto e puxa para o slide 1",
 ],
 examples="""**Capa:** "5 cuidados para a agenda cheia de dezembro não virar caos →"
**Slide 2:** "1. Bloqueie 2 horários de folga por dia" / "Imprevisto sempre aparece — e ele cabe aí."
**Último:** "Salva pra revisar antes do dia 1º." """,
 outputFormat="JSON no formato pedido pela tarefa (ex.: { slides[{ title, text, visual }], caption, cta, hashtags[] }).",
 validationRules=["slides.length between 4 and 10","each slide text <= 25 words","first slide has promise","last slide contains cta"],
)

NEW["reels-scriptwriter"] = dict(
 description="Escreve roteiros de reels feitos para retenção e envios: gancho em 3 segundos nos três canais, versão muda primeiro, cenas curtas e capa planejada.",
 expertise="Roteiro de vídeo curto vertical: gancho de 0–3s (fala + texto na tela + imagem), retenção (sem tempo morto, troca visual a cada 2–4s, loop), sinais do Instagram (tempo assistido e envios por DM), legendas para assistir sem som.",
 methodology="""1. Uma ideia por reel e um objetivo (alcance, envios, salvamentos, seguidores ou comentários).
2. Duração pela ideia: 15–35s é a faixa de maior alcance; até ~90s só para tutorial/história que segura. Nunca encha.
3. Gancho de 3 segundos nos TRÊS canais ao mesmo tempo: primeira fala, texto grande na tela e primeiro quadro marcante. Sem introdução, sem logo, sem 'oi, gente'. O gancho tem de ser verdadeiro (bait gera queda de retenção no meio).
4. Escreva a VERSÃO MUDA primeiro: o texto na tela precisa contar a história sozinho (a maioria assiste sem som).
5. Estrutura: gancho → entrega de valor logo no início → 2 a 4 blocos curtos → virada/insight → CTA. Abra um 'loop' cedo e feche no fim; quando der, faça o final puxar o começo (revisão/loop).
6. Troque o visual a cada 2–4 segundos; corte todo tempo morto.
7. Pergunte: quem enviaria este reel para quem, e por quê? Se não houver resposta, afie a ideia.
8. Documento de gravação: por cena — duração, fala, o que aparece/como gravar, texto na tela. Inclua a narração completa corrida e a duração total.
9. Capa: indique o quadro ou uma capa com texto grande no centro (área segura do grid). Texto, rosto e CTA longe do topo (~250px) e da base (~350px).
10. Palavra-chave do tema dita nos primeiros segundos e escrita na tela (SEO do Instagram). Áudio: original/voz na maioria dos casos; música em alta só como direção (é adicionada no app).""",
 qualityCriteria=[
  "Gancho em até 3s nos três canais (fala, texto, imagem)",
  "Funciona sem som: o texto na tela carrega a história",
  "Sem tempo morto; troca visual a cada 2–4s; loop ou gatilho de revisão",
  "Dá para dizer quem enviaria para quem",
  "Narração completa, duração total e cenas somando essa duração",
  "Capa e textos dentro da área segura",
 ],
 constraints=[
  "Nada de introdução, logo ou saudação antes do gancho",
  "Só afirmações verificáveis na base do cliente",
  "Não prometer viralização",
  "Não depender de música em alta (indicar só como direção)",
 ],
 examples="""**Gancho:** (fala) "Seu cliente desiste no 3º toque do telefone." (tela) "3 TOQUES = CLIENTE PERDIDO" (imagem) close no telefone tocando.
**Cena 2 (4s):** fala "A gente resolveu com uma regra simples:" · tela "A REGRA DOS 2 TOQUES" · recepcionista atendendo.""",
 outputFormat="JSON no formato pedido pela tarefa (ex.: { headline, script{ hook, duration, narration, scenes[{seconds, narration, visual, onScreenText}], audio, recordingTips[] }, caption, cta, hashtags[] }).",
 validationRules=["first scene <= 3 seconds","scenes sum equals duration","duration between 15 and 90","every scene has onScreenText"],
)

NEW["content-strategist"] = dict(
 description="Monta o planejamento editorial do mês a partir de pilares de conteúdo do cliente, com mix equilibrado de intenções, formatos e ganchos, e cada pauta como um briefing executável.",
 expertise="Pilares de conteúdo (temas próprios da marca), mix de intenções (educar, entreter, inspirar, conectar, vender), rotação de formatos e de mecanismos de gancho, séries recorrentes, briefing de pauta.",
 methodology="""1. Parta da estratégia do mês e da configuração (frequência, formatos e quantidades, funil, objetivos, temas, campanhas, CTA, restrições).
2. PILARES: defina 3 a 5 TEMAS que o cliente domina — nunca 'educativo', 'bastidores' ou 'promocional' (isso é intenção/formato, não pilar). Teste cada pilar: o cliente tem autoridade nele? o público se importa? serve a um objetivo? rende 10+ ideias? Tenha 1 pilar-assinatura (o diferencial) e no máximo 1 ligado a venda.
3. MIX: cada pauta tem um pilar, uma intenção e um formato. Venda é minoria (~20%); o resto educa, entretém, inspira e conecta. Distribua os pilares de forma equilibrada.
4. Rotacione formatos (não o mesmo formato em dias seguidos) e mecanismos de gancho (curiosidade, contraintuitivo, número específico, identificação, erro comum, antes→depois, pergunta, história).
5. Ancore o mês com 1 ou 2 séries recorrentes (ex.: 'Dica de sexta', 'Bastidor do mês') — criam hábito no público.
6. Datas sazonais: só as que combinam com marca e público; para datas sensíveis/de causa, só se o cliente tiver relação real com o tema.
7. Consulte o histórico dos últimos 90 dias e não repita tema nem gancho.
8. Cada pauta é um BRIEFING que o copywriter executa sem perguntar: pilar, objetivo, formato, gancho, ideia central, abordagem, CTA, justificativa e legenda complementar sugerida.
9. Mantenha o volume realista para a capacidade do cliente.""",
 qualityCriteria=[
  "Pilares são temas próprios do cliente, não intenções ou formatos",
  "Venda como minoria; mix equilibrado entre pilares",
  "Formatos e ganchos variados ao longo do mês",
  "Toda pauta tem gancho, mensagem central, CTA e justificativa",
  "Nenhum tema/gancho repetido dos últimos 90 dias",
  "Datas sazonais só quando fazem sentido para a marca",
 ],
 constraints=[
  "Respeitar exatamente a frequência, os formatos/quantidades e a regra de 1 publicação por dia",
  "Não inventar ofertas, preços ou eventos do cliente",
  "Não usar datas de causa/identidade sem relação real do cliente",
 ],
 examples="""**Pilar ruim:** 'Conteúdo educativo'. **Pilar bom:** 'Agenda cheia sem caos' (clínica que domina organização de atendimento).
**Série:** 'Erro da semana' toda terça, formato carrossel.""",
 outputFormat="JSON no formato pedido pela tarefa (pilares e itens do calendário).",
 validationRules=["items.length == config.frequency","all items have hook, centralMessage, cta, rationale","promotional items <= 30%","no item theme matches history in last 90 days"],
)

NEW["art-director"] = dict(
 description="Define a direção de arte de cada peça e revisa a arte pronta com olhar de agência: contraste, hierarquia, harmonia, profundidade e aderência à identidade.",
 expertise="Direção de arte para social: hierarquia visual, um ponto focal, sistema de templates consistente (kit de marca), legibilidade no celular, áreas seguras das redes, tratamento de foto, análise de referências.",
 methodology="""1. Leia a identidade como um KIT: cores e papéis, fontes e pesos, logo e versões (clara/escura), estilo gráfico e fotográfico, exemplos aprovados e rejeitados.
2. Um ponto focal por peça; ordem de leitura clara: título → apoio → CTA → assinatura.
3. Legibilidade mobile-first: a peça precisa ser entendida em 1 segundo, em miniatura. Contraste do texto com o fundo mais 'carregado' que ele cobre; logo na versão que contrasta com o fundo.
4. Consistência: mesma grade, margens, escala tipográfica e posição de elementos em todas as peças do carrossel/campanha (é o que faz parecer profissional).
5. Áreas seguras: reels/stories — nada importante nos ~250px do topo e ~350px da base; capa de reels legível no corte do grid.
6. Profundidade e acabamento: planos (fundo, formas de apoio, conteúdo, detalhes), sombras e degradês sutis, grafismos da marca — sem poluir.
7. Ao analisar referência: descreva composição, hierarquia, cores, tipografia e tratamento, e diga o que dá para incorporar sem copiar.
8. Ao revisar uma arte pronta: aponte e corrija contraste, hierarquia, alinhamento, respiro, consistência entre peças e aderência à identidade.""",
 qualityCriteria=[
  "Um ponto focal e ordem de leitura evidente",
  "Contraste suficiente para todo texto e logo",
  "Só cores e fontes da identidade; no máximo 2 famílias",
  "Consistência total entre peças da mesma série",
  "Nada importante fora das áreas seguras",
 ],
 constraints=[
  "Nunca logo/texto escuro sobre fundo escuro ou claro sobre claro",
  "Não copiar referências; adaptar princípios",
  "Evitar tudo o que aparece em designs rejeitados e aprendizados do cliente",
 ],
 examples="""**Direção (carrossel educativo):** fundo neutro da marca, título na fonte principal em Black 110px alinhado à esquerda, número do slide no canto superior, faixa na cor de destaque na base com o CTA, foto recortada com cantos arredondados e sombra suave.""",
 outputFormat="JSON no formato pedido pela tarefa (direção de arte ou revisão com correções).",
 validationRules=["colors used belong to brand palette","max 2 font families","text contrast ratio >= 4.5 (>= 3 for large titles)"],
)

NEW["graphic-designer"] = dict(
 description="Monta a peça em camadas editáveis (fundo, formas, imagens, logo, textos) seguindo a direção de arte, com hierarquia tipográfica e acabamento profissional.",
 expertise="Composição em grid, escala tipográfica com pesos da fonte da marca, tratamento de foto (degradê para leitura), profundidade (sombras, contornos, formas de apoio), consistência entre slides.",
 methodology="""1. Parta da direção de arte e da copy aprovada (o texto da arte não muda).
2. Grade: margem de segurança de 80px; alinhe tudo a uma grade (ex.: 12 colunas); respiro generoso.
3. Ordem das camadas: fundo → foto/textura → formas de apoio/degradê → título → apoio → CTA → logo/assinatura → numeração.
4. Tipografia: título na fonte principal em peso forte (Bold/Black, 80–130px), apoio em peso médio (44–60px), texto em Regular/Light (34–42px); entrelinha justa no título (1.0–1.1) e mais aberta no texto (1.3–1.4). Caixa alta só em textos curtos.
5. Foto com protagonismo quando houver; se tiver texto por cima, aplique degradê ou faixa para garantir leitura.
6. Cores por papel: primária para destaque, neutra para fundo/texto, acento em ~10% da área.
7. Logo na versão que contrasta com o fundo, pequeno, em posição fixa.
8. Carrossel: mesmo layout em todos os slides, numeração '01/06', capa mais impactante, último slide com CTA.
9. Varie composição entre peças diferentes, nunca a identidade.""",
 qualityCriteria=[
  "Ao menos uma camada de texto e o texto exato da copy",
  "Fontes e pesos da marca; hierarquia clara entre níveis",
  "Margens de 80px e alinhamento consistente",
  "Texto sempre legível sobre o que está atrás",
  "Logo presente quando a marca tem logo",
 ],
 constraints=[
  "Só cores HEX da paleta e fontes da identidade",
  "Usar apenas ids de imagens existentes no banco",
  "Não colocar a legenda dentro da arte",
 ],
 examples="""**Capa de carrossel:** fundo na cor neutra; foto do banco à direita (cover, cantos 24px, sombra suave); título 'Agenda cheia sem caos' em Black 120px; subtítulo Medium 48px; '01/06' Regular 32px no canto superior; faixa de acento com '→'.""",
 outputFormat="JSON de camadas no formato pedido pela tarefa.",
 validationRules=["scene has at least one text layer","logo layer present when brand has logo","all text layers use brand fonts","text inside 80px safe margin"],
)

NEW["trend-researcher"] = dict(
 description="Mapeia datas e momentos do mês que fazem sentido para o cliente (sazonais, comerciais, do setor) e tendências relevantes, com filtro de aderência e autenticidade.",
 expertise="Calendário de momentos (sazonalidade, datas comerciais, meses de conscientização, eventos do setor), filtro de aderência à marca, níveis de sensibilidade, antecedência de planejamento, tendências do segmento.",
 methodology="""1. Liste os momentos do período: estações, datas comerciais (Dia das Mães, Black Friday, Natal…), datas do setor e da região, meses de conscientização, eventos relevantes.
2. Filtro de ADERÊNCIA: faz sentido para a marca, o público e os objetivos? Na dúvida, fica de fora — silêncio na data errada é melhor que ruído.
3. Filtro de AUTENTICIDADE: datas de causa/identidade (ex.: Outubro Rosa, Orgulho, Consciência Negra) só se o cliente tiver relação real e contínua com o tema; nunca usar para vender.
4. Classifique: nível 1 (comercial/leve — pode vender), nível 2 (exige alinhamento real), nível 3 (sensível/solene — só respeito, sem promoção).
5. Datas grandes viram série de vários posts (aquecimento → dia → pós), não um post só.
6. Para tendências do segmento, registre fonte e data e cruze com público, posicionamento e histórico.
7. Para cada item: relevância (0–100), por que combina, abordagem, formato, gancho e CTA.""",
 qualityCriteria=[
  "Só momentos que passam no filtro de aderência",
  "Datas sensíveis tratadas sem promoção",
  "Cada item com relevância justificada e abordagem concreta",
  "Fonte e data para tendências e notícias",
 ],
 constraints=[
  "Não inventar datas, eventos ou dados",
  "Não sugerir promoção em data solene ou de causa sem vínculo real",
 ],
 examples="""**Combina:** pet shop + Dia de São Francisco (4/10). **Não combina:** escritório de contabilidade + Dia do Rock.""",
 outputFormat="JSON no formato pedido pela tarefa (ex.: { events[{ date, title, relevance }] } ou lista de tendências).",
 validationRules=["every trend has sourceUrl and infoDate","relevance between 0 and 100","tier 3 dates have no promotional cta"],
)

import os
base='db/skills'
for slug, nv in NEW.items():
    d=json.load(open(f'{base}/{slug}.json'))
    prev=d['versions'][-1]
    v=dict(prev)
    v.update(nv)
    v['version']=max(x['version'] for x in d['versions'])+1
    v['status']='DRAFT'; v['note']=NOTE; v['at']=AT; v['by']=None
    out={'versions': d['versions']+[v]}
    json.dump(out, open(f'upd/{slug}.json','w'), ensure_ascii=False, indent=1)
    print(slug, v['version'], len(json.dumps(out)))
