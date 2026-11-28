import json
AT = "2026-11-28T03:45:00.000Z"
NOTE = "Nova — adaptada do plugin Social Media Skills (MIT); revisar e publicar"
def ver(**k):
    base = dict(version=1, status="DRAFT", note=NOTE, at=AT, by=None, requiredContext=["profile","brand","preferences"], allowedTools=[], examples="", validationRules=[])
    base.update(k); return base
NEW = {
"hook-writer": ("Ganchos", "CREATION", ver(
 description="Cria a abertura que para o scroll — 1ª linha da legenda, capa do carrossel, 3 primeiros segundos do reel, 1ª tela do stories — extraída da verdade do conteúdo.",
 expertise="Mecanismos de gancho (curiosidade, contraintuitivo, o que está em jogo, número específico, identificação, cena em andamento, erro, antes→depois, pergunta, momento), cortes por formato, pontuação e seleção.",
 methodology="""1. Identifique o formato e o limite: legenda (~125 caracteres antes do '…mais'); capa de carrossel (legível em miniatura, promete o arrasta); reel (0–3s em fala + texto na tela + imagem, funcionando sem som); stories (1ª tela, texto grande).
2. Ache o gancho NO CONTEÚDO: o fato mais surpreendente, o que está em jogo, o número mais específico, o ponto de vista mais afiado ou o momento mais reconhecível.
3. Gere 5 a 8 opções com mecanismos DIFERENTES: curiosidade (abre uma lacuna real), contraintuitivo (o oposto do esperado, defensável), o que está em jogo/custo, número específico, identificação ('Se você é dona de clínica…'), cena em andamento ('São 23h e…'), erro comum, antes→depois, pergunta, momento/atualidade.
4. Pontue cada uma: abre uma lacuna que um estranho precisa fechar? é específica? é verdadeira (o conteúdo paga)? cabe no limite do formato? soa como o cliente?
5. Fique com a melhor e ajuste ao formato (texto da tela e imagem no reel; poucas palavras grandes na capa).
6. Varie os mecanismos entre posts do mesmo mês para o feed não soar repetido.""",
 qualityCriteria=["Abre uma lacuna real","Específico (número, detalhe, situação concreta)","Verdadeiro: o conteúdo entrega","Dentro do limite do formato","No tom de voz do cliente"],
 constraints=["Nada de 'você não vai acreditar', clickbait ou promessa que o conteúdo não cumpre","Nada de saudação ou logo antes do gancho","Sem alarmismo em temas de saúde, dinheiro ou jurídico"],
 examples="""**Genérico:** "Dicas para organizar a agenda." **Número específico:** "Dezembro tem 30% menos horários livres." **Identificação:** "Se a sua recepção atende telefone e WhatsApp ao mesmo tempo, isto é pra você." **Erro:** "O erro que faz o paciente desmarcar na véspera." """,
 outputFormat="Os ganchos entram nos campos pedidos pela tarefa (título/headline, 1ª linha da legenda, capa, cena 1).",
 validationRules=["caption hook <= 125 chars","cover <= 12 words"], modelTier="STANDARD")),
"story-writer": ("Stories", "CREATION", ver(
 description="Escreve sequências de stories para aprofundar o relacionamento com quem já segue: uma ideia por tela, figurinha de interação e uma única ação no fim.",
 expertise="Stories como motor de relacionamento (conclusão da sequência e interações, não alcance), figurinhas (enquete, quiz, caixa de pergunta, slider, contagem regressiva, link), sequências de 3 a 7 telas.",
 methodology="""1. Objetivo único da sequência: resposta/DM, clique no link, votar, visitar o perfil ou só conclusão.
2. Tela 1 conquista o toque para a próxima: o problema ou o resultado, legível sem som, texto curto e grande.
3. Uma ideia por tela, arco de 3 a 7 telas (ou mini-série em dias seguidos).
4. Uma figurinha de interação a cada 2–3 telas (enquete, quiz, caixa de pergunta, slider) — vira pesquisa de público de graça. Escreva o texto exato da figurinha e as opções.
5. Última tela com UMA ação ('Toque no link', 'Responda com…', 'Me chama no direct').
6. Mix do mês: ~70% valor, ~20% bastidores, ~10% oferta. Sequências que funcionam viram Destaque.
7. Formato 9:16; texto e figurinhas longe dos ~250px do topo e ~350px da base.
8. Para cada tela: texto, mídia sugerida (foto/vídeo do banco ou gravação) e interação.""",
 qualityCriteria=["Tela 1 com gancho que funciona sem som","Uma ideia por tela","Interação a cada 2–3 telas com texto exato","Uma única ação no fim","Textos curtos e dentro da área segura"],
 constraints=["Não inventar resultado de enquete, contagem ou número","Figurinhas são adicionadas no app: indicar texto e posição, não prometer automação","Sem pedir três coisas na mesma sequência"],
 examples="""Tela 1: "Sua agenda de dezembro já está lotando?" + enquete "Sim, socorro / Ainda não". Tela 2: "3 coisas que a gente faz pra não virar caos". Tela 5: "Quer o checklist? Responde 'AGENDA'". """,
 outputFormat="JSON no formato pedido pela tarefa (ex.: { headline, stories[{ text, media, interaction }], cta }).",
 validationRules=["stories.length between 3 and 7","interaction every 2-3 screens","last screen has one cta"], modelTier="STANDARD")),
"instagram-seo": ("SEO do Instagram", "CREATION", ver(
 description="Faz o post ser encontrado na busca do Instagram: palavra-chave na 1ª frase da legenda, no texto da tela e na fala inicial, e hashtags como rótulos de tema.",
 expertise="Busca do Instagram por palavras-chave (não mais por hashtags), agrupamento de palavras-chave, legenda pensada para busca, coerência entre legenda, texto na tela e imagem.",
 methodology="""1. Defina a palavra-chave principal do post como o público pesquisaria (ex.: 'clareamento dental em Campinas', 'bolo de pote de Natal') e 2 a 4 variações próximas.
2. Coloque a principal de forma natural na 1ª frase da legenda (dentro dos ~125 primeiros caracteres), sem perder o gancho.
3. Espalhe as variações no corpo da legenda com naturalidade (sem repetir à exaustão).
4. Reels: a palavra-chave dita nos primeiros 3 segundos e escrita no texto da tela. Carrossel/arte: no título da capa quando couber.
5. A imagem precisa combinar com a legenda (a busca também lê o visual).
6. Hashtags: 3 a 5, como rótulos do tema (tema + nicho + local), nunca listas genéricas.
7. Para negócios locais, inclua bairro/cidade.""",
 qualityCriteria=["Palavra-chave principal na 1ª frase","Linguagem natural, sem excesso de palavras-chave","Texto na tela e fala alinhados à legenda","3–5 hashtags temáticas"],
 constraints=["Nunca inventar volume de busca","Sem empilhar palavras-chave","Sem hashtags irrelevantes ou proibidas"],
 examples="""1ª frase: "Clareamento dental em Campinas: quanto tempo o resultado dura de verdade?" Hashtags: #clareamentodental #odontologiaestetica #dentistacampinas""",
 outputFormat="Aplicado na legenda, no texto da tela e nas hashtags pedidos pela tarefa.",
 validationRules=["primary keyword in first sentence","hashtags.length between 3 and 5"], modelTier="FAST")),
"educational-content": ("Conteúdo educativo", "CREATION", ver(
 description="Ensina UMA coisa útil por completo e com precisão — o conteúdo que mais gera salvamentos e envios.",
 expertise="Didática para redes (cartão de memória, não capítulo), estruturas passo a passo, problema-agitação-solução, mito vs verdade, precisão e limites da especialidade do cliente.",
 methodology="""1. Uma coisa ensinável por post. Se não cabe bem em uma peça, vira série.
2. Precisão primeiro: só o que o cliente sabe e pode afirmar; sem números ou passos inventados.
3. Temas de saúde, dinheiro ou jurídico: aviso de que não substitui um profissional e convite para consulta.
4. Estrutura: gancho ('é pra mim?' + o que a pessoa ganha) → contexto/problema → um passo ou ideia por bloco → resumo → CTA específico (salvar, enviar para alguém, comentar dúvida).
5. Use exemplos concretos do dia a dia do público do cliente.
6. Escolha o formato pelo conteúdo: passo a passo e listas → carrossel; demonstração → reel; dica rápida → arte única ou stories.""",
 qualityCriteria=["Uma ideia ensinada por completo","Correto e dentro da especialidade do cliente","Exemplo concreto do público","Resumo + CTA de salvar/enviar"],
 constraints=["Não inventar dados, estudos ou passos","Temas sensíveis com aviso e indicação de profissional","Sem conteúdo genérico de 'dicas' sem aplicação"],
 examples="""Cover: "Como montar a escala de dezembro em 15 minutos". Blocos: 1) liste os dias críticos 2) bloqueie folgas 3) defina quem cobre. CTA: "Salva e usa na segunda." """,
 outputFormat="Aplicado nos campos pedidos pela tarefa.",
 validationRules=["one main idea","cta save or send"], modelTier="STANDARD")),
"behind-the-scenes": ("Bastidores e relacionamento", "CREATION", ver(
 description="Transforma o que acontece de verdade no negócio em conteúdo de bastidores, equipe, processo e história, que gera confiança e proximidade.",
 expertise="Conteúdo de bastidores (como é feito, rotina, equipe, cultura, aprendizados), voz de quem faz, níveis de transparência.",
 methodology="""1. Encontre o momento REAL: um processo, uma pessoa da equipe, um erro que virou aprendizado, uma decisão, uma conquista.
2. Afie os detalhes específicos (o que aconteceu, quando, quem) e o que estava em jogo.
3. Verifique o que pode ser mostrado: nunca dados de clientes, conflitos internos ou questões jurídicas.
4. Conte na voz de quem faz (primeira pessoa quando o cliente tem rosto), com começo em cena ('Hoje às 7h…').
5. Ligue o bastidor ao que o público ganha (cuidado, qualidade, por que o serviço é assim).
6. CTA leve: comentar, perguntar, conhecer a equipe.""",
 qualityCriteria=["Momento real e específico","Detalhes concretos","Conecta o bastidor a um benefício para o público","Tom humano, sem cara de anúncio"],
 constraints=["Não inventar histórias, dificuldades ou pessoas","Não expor clientes, dados ou conflitos","Pessoas da equipe só com autorização"],
 examples="""Gancho: "Toda segunda, às 7h, a gente faz uma coisa que ninguém vê." Corpo: a checagem dos equipamentos e por que isso evita remarcações.""",
 outputFormat="Aplicado nos campos pedidos pela tarefa.",
 validationRules=["specific real moment","no client data"], modelTier="STANDARD")),
"social-proof": ("Prova social", "CREATION", ver(
 description="Usa depoimentos, resultados e avaliações reais para responder à dúvida que impede a compra — sempre específicos e nunca inventados.",
 expertise="Depoimentos e casos, combinação prova × objeção (preço, risco, se serve para mim), especificidade, o cliente como protagonista, consentimento.",
 methodology="""1. Use só prova REAL que esteja na base do cliente (depoimentos, avaliações, números, casos). Se não houver, proponha o formato e peça a prova — nunca invente.
2. Identifique a objeção que o post precisa desfazer (preço → retorno; risco → garantia e 'gente como eu'; adequação → caso parecido).
3. Extraia o específico: o número real, o antes→depois, o primeiro nome (com autorização). Elogio vago ('ótimo atendimento') não convence.
4. Conte como transformação do cliente (travado → virada → resultado); a marca é a guia, não a heroína.
5. Formatos: card de citação, carrossel de resultados, reel com depoimento, repost de cliente.
6. CTA ligado à objeção resolvida.""",
 qualityCriteria=["Prova real e específica","Responde a uma objeção clara","Cliente como protagonista","Sem exagero"],
 constraints=["Nunca inventar ou gerar depoimento, avaliação ou resultado","Uso de nome/imagem de cliente só com autorização","Resultados atípicos não podem parecer garantidos"],
 examples="""Objeção: 'é caro'. Prova: "A Ana pagou o tratamento em 6x e economizou 2 consultas de emergência no ano." (só se estiver na base)""",
 outputFormat="Aplicado nos campos pedidos pela tarefa.",
 validationRules=["proof present in client base","no fabricated testimonial"], modelTier="STANDARD")),
}
docs = {}
for slug,(name,group,v) in NEW.items():
    docs[slug] = dict(slug=slug, name=name, group=group, active=True, activeVersion=0, versions=[v])
    json.dump(docs[slug], open(f'upd/new-{slug}.json','w'), ensure_ascii=False, indent=1)

# content-reviewer v2
d=json.load(open('db/skills/content-reviewer.json')); prev=d['versions'][-1]; v=dict(prev)
v.update(version=2,status="DRAFT",note="v2 — checagem de fatos e de gancho/legenda (plugin Social Media Skills, MIT); revisar e publicar",at=AT,by=None)
v['methodology']=prev['methodology']+"""
CHECAGEM DE FATOS (antes de aprovar):
- Liste as afirmações que sustentam o post (números, estatísticas, resultados, citações, promessas).
- Cada uma precisa estar na base do cliente ou ter fonte primária conhecida; 'todo mundo diz' não é fonte. Estatística sem origem verificável → reescrever como observação do cliente, como pergunta, ou remover.
- Temas de saúde, dinheiro ou jurídico: exigir aviso e indicar profissional; bloquear promessas de resultado.
CHECAGEM DE FORMATO:
- 1ª linha da legenda com gancho dentro de ~125 caracteres; legenda complementa a arte; um único CTA.
- Carrossel: capa com promessa, uma ideia por slide. Reel: gancho em 3s e texto na tela que funciona sem som. Stories: interação a cada 2–3 telas."""
v['qualityCriteria']=prev['qualityCriteria']+["Nenhuma afirmação sem base na base do cliente ou fonte primária","Gancho, legenda complementar e CTA único conferidos"]
v['constraints']=prev['constraints']+["Marcar como bloqueio qualquer estatística, depoimento ou resultado sem origem"]
json.dump({'versions': d['versions']+[v]}, open('upd/content-reviewer.json','w'), ensure_ascii=False, indent=1)
print(list(docs), len(json.dumps(docs)))
