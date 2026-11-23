# LinkedIn auto-apply

Container que varre vagas no LinkedIn, pontua cada uma contra o seu perfil, enfileira as que fazem
sentido e se candidata pela Candidatura Simplificada — uma a cada ~3 minutos, com teto diário.

Node + Playwright, dentro do Docker. Sem senha no código. Nada sai da sua máquina.

```
┌─ descobrir ────────┐   ┌─ pontuar ──────────┐   ┌─ fila ──────┐   ┌─ candidatar ───────┐
│ buscas do LinkedIn │ → │ score 0-100 contra │ → │ melhores    │ → │ Easy Apply,        │
│ + filtro de título │   │ o seu perfil.json  │   │ primeiro    │   │ 1 a cada ~3 min    │
└────────────────────┘   └────────────────────┘   └─────────────┘   └────────────────────┘
                                                                              ↓
                                                            pergunta que não sei responder?
                                                            → aborta e manda pra revisão manual
```

---

## Leia antes de usar

**Isto viola os Termos de Uso do LinkedIn.** A plataforma proíbe automação de navegação e
candidatura. A consequência possível é restrição ou banimento permanente da sua conta — e com ela
seu histórico, sua rede e o canal onde as vagas estão. Não existe configuração que elimine esse
risco: o LinkedIn detecta automação por fingerprint do browser, padrões de interação, ordem de
requisições e volume, não só por cadência. O intervalo e os tetos deste projeto **reduzem** a
exposição; não a zeram.

Use com uma noção clara do que está em jogo. A decisão é sua.

**Duas coisas que este projeto se recusa a fazer**, por desenho, e que você não deveria querer:

1. **Não inventa resposta de pergunta de triagem.** Se um campo obrigatório não tem resposta no seu
   `config/respostas.json`, a vaga é abortada e marcada para revisão manual. Deixar um bot responder
   "5 anos de experiência" por você é mentir para um empregador em seu nome, e isso desmonta na
   primeira entrevista técnica.
2. **Não resolve CAPTCHA nem contorna verificação.** Se o LinkedIn pedir, o bot para e te chama pelo
   VNC para você resolver. Burlar verificação é o que transforma "automação" em "fraude".

---

## Começando

Você precisa de Docker e de uma conta no LinkedIn com o perfil já preenchido (o bot reaproveita o
CV e os dados que já estão lá).

### 1. Configure

```bash
cp .env.example .env
cp config/perfil.example.json   config/perfil.json
cp config/respostas.example.json config/respostas.json
cp config/busca.example.json     config/busca.json
```

Agora edite os três (detalhes em [Configuração](#configuração) abaixo). O que não pode ficar como
está:

- `config/perfil.json` — suas skills, cargos-alvo e experiências
- `config/respostas.json` — **pretensão salarial** e **nível de inglês** começam `null` de propósito.
  Enquanto estiverem assim, toda vaga que perguntar vai para revisão manual em vez de ser respondida
  errado.

### 2. Build e login

```bash
docker compose build
```

```bash
docker compose run --rm --service-ports bot login
```

Abra **http://localhost:7900** no seu navegador: você vai ver o Chromium do container. Faça login no
LinkedIn ali, resolvendo 2FA se aparecer. Sua senha é digitada direto no browser — o bot não vê e
não guarda. A sessão fica num volume do Docker, então o login é só desta vez.

### 3. Teste sem enviar nada

Com `MODO=dry` no `.env` (o padrão), o bot faz o fluxo inteiro — abre a vaga, preenche o formulário,
chega até o botão de enviar — e **descarta** em vez de enviar.

```bash
docker compose run --rm bot descobrir
```

```bash
docker compose run --rm bot fila
```

```bash
docker compose run --rm --service-ports bot aplicar
```

Assista pelo VNC. Confira nos logs cada campo que ele preencheu (`data/bot.log`) e os prints em
`data/screenshots/`. Só passe adiante quando o preenchimento estiver certo.

### 4. Ligue de verdade

Troque no `.env`:

```
MODO=real
```

```bash
docker compose up
```

Ele descobre, enfileira e se candidata respeitando intervalo, tetos e janela de horário. `Ctrl+C`
encerra depois da vaga atual.

---

## Comandos

| comando | o que faz |
|---|---|
| `docker compose run --rm --service-ports bot login` | login manual via VNC (uma vez) |
| `docker compose run --rm bot descobrir` | varre as buscas, pontua e enfileira |
| `docker compose run --rm bot fila` | mostra a fila e o resumo por status |
| `docker compose run --rm --service-ports bot aplicar` | candidata-se a **uma** vaga (a melhor pendente) |
| `docker compose up` | loop completo: descobre e candidata-se até o teto |
| `docker compose run --rm bot teste` | roda os testes das regras de resposta e score |
| `node src/painel.mjs` | gera `data/painel.html` — painel visual pra abrir no navegador |

---

## Configuração

### `.env` — ritmo e segurança

| variável | padrão | o que faz |
|---|---|---|
| `MODO` | `dry` | `dry` não envia nada. `real` envia de verdade. |
| `INTERVALO_MINUTOS` | `3` | base do intervalo entre candidaturas |
| `JITTER` | `0.4` | variação de ±40%. **Não coloque 0** — intervalo fixo é padrão de robô. |
| `MAX_POR_SESSAO` | `10` | teto por execução |
| `MAX_POR_DIA` | `15` | teto diário (persiste em `data/contador.json`) |
| `PAUSA_LONGA_A_CADA` / `_MINUTOS` | `5` / `20` | pausa longa periódica |
| `JANELA_HORARIO` | `08:00-20:00` | só opera nesse intervalo |
| `SCORE_MINIMO` | `55` | abaixo disso nem entra na fila |
| `HEADLESS` | `false` | headless é mais detectável e te impede de assumir o controle |

### `config/perfil.json` — quem você é

O score sai daqui. O que mais importa:

- **`skills.core` / `fortes` / `familiar`** — onde cada tecnologia entra muda o score direto
  (core vale 100% da cobertura, fortes 85%, familiar 50%)
- **`cargosAlvo`** — títulos que você aceita; se nenhum casa, a vaga perde 15 pontos
- **`excluir`** — regras com regex; `"descartar": true` zera a vaga de cara
- **`experiencias[].bullets[].tags`** — é isso que faz o CV adaptado do modo manual funcionar

### `config/busca.json` — onde procurar

Cada entrada em `buscas` virá uma busca no LinkedIn, com os filtros nativos dele (nível,
modelo de trabalho, data de publicação, só Candidatura Simplificada). `bloquearTitulo` descarta por
título **antes** de abrir a vaga — é o filtro mais barato, use bastante.

### `config/respostas.json` — o que o bot pode dizer no seu nome

**É o arquivo mais importante do projeto.** Cada regra tem um `quando` (regex contra o rótulo do
campo) e um `valor`.

```json
{ "quando": "pretens|salarial|salary", "valor": null }
```

`null` significa "não sei responder" → a vaga vai para revisão manual. É o comportamento certo para
qualquer coisa que você não decidiu ainda.

**A ordem das regras importa: a primeira que casar é a que vale.** Por isso as tecnologias
específicas vêm antes da pergunta genérica de anos de experiência — senão "quantos anos com
Kubernetes?" seria respondido com o seu tempo total de carreira. Há teste cobrindo exatamente isso.

Quando a mesma pergunta pode vir como número ou como Sim/Não, use os dois campos:

```json
{
  "quando": "\\b(kubernetes|kafka|aws)\\b",
  "valor": "0",
  "valorSimNao": "Não"
}
```

Toda pergunta que o bot não souber responder é anotada em
`data/perguntas-sem-resposta.txt`, já com um rascunho da regra para você colar aqui. Esse arquivo é
o ciclo de melhoria do projeto: rode em `dry`, leia o que apareceu, complete, repita.

---

## O que o bot faz quando algo dá errado

| situação | o que acontece |
|---|---|
| campo obrigatório sem resposta conhecida | aborta a vaga → `revisao-manual`, anota a pergunta |
| validação do LinkedIn barrou o passo | aborta → `revisao-manual` com a mensagem de erro |
| formulário não avançou ao clicar "Avançar" | aborta → `revisao-manual` (campo que ele não viu) |
| CAPTCHA ou "atividade incomum" | **para** e te chama pelo VNC; volta sozinho quando você resolver |
| conta restringida | para e avisa pra você **não** reiniciar |
| vaga sem Candidatura Simplificada | marca e segue (use o modo manual nessas) |
| seletor do LinkedIn mudou | screenshot em `data/screenshots/` + log |

Status da fila: `pendente`, `aplicada`, `simulada` (dry-run), `pulada` (score baixo),
`revisao-manual`, `erro`, `sem-candidatura-simplificada`.

---

## Painel

```bash
node src/painel.mjs
```

Gera `data/painel.html`: um arquivo único, sem internet e sem dependências, que você abre no
navegador. Mostra o modo atual em destaque (dry ou real), quantas candidaturas saíram **de verdade**
contra quantas foram só simuladas, a fila filtrável por status com o motivo de cada descarte, e as
perguntas que o bot não soube responder.

Ele lê os mesmos arquivos de `data/`, então basta rodar de novo depois de cada rodada para atualizar.

> O painel mostra o que o **bot registrou**. A fonte da verdade sobre o que foi realmente enviado é
> a página [Minhas vagas → Candidaturas](https://www.linkedin.com/my-items/saved-jobs/?cardType=APPLIED)
> no LinkedIn. O painel tem um link direto para ela.

## Saída

Tudo em `data/` (fora do Git):

- `candidaturas.csv` — uma linha por tentativa: vaga, empresa, score, resultado, quantas perguntas
  foram respondidas. Abre no Excel.
- `fila.json` — a fila, com score e motivo de cada decisão
- `perguntas-sem-resposta.txt` — o que completar em `respostas.json`
- `bot.log` — log completo, incluindo cada campo preenchido
- `screenshots/` — prints de todo erro e de todo dry-run

---

## Modo manual (CV sob medida)

A Candidatura Simplificada usa o CV que está salvo no seu LinkedIn — igual para todas as vagas. Para
as vagas boas (score alto) ou que não têm Easy Apply, vale mandar CV adaptado:

```bash
node manual/vagas.mjs nova "Desenvolvedor Backend Node - Acme"
```

Cole a descrição no arquivo criado em `manual/vagas/`, e:

```bash
node manual/vagas.mjs gerar desenvolvedor-backend-node-acme
```

Gera em `saida/<slug>/` um `cv.md` com seus bullets **reordenados por relevância para aquela vaga**,
mais `carta.md` e `respostas.md`. Nada é inventado: só reordena e seleciona o que já está no
`perfil.json`. Usa o mesmo score do bot (`src/avaliar.mjs`).

`node manual/vagas.mjs` sem argumentos lista os comandos (`score`, `status`, `follow`).

---

## Manutenção

**Os seletores do LinkedIn mudam.** É a causa número um de quebra. Estão concentrados no topo de
`src/descobrir.mjs` e `src/candidatar.mjs`, cada um como uma **lista de tentativas** — o código usa o
primeiro que existir na página. Quando quebrar: rode em `dry`, olhe o screenshot, inspecione o
elemento no VNC e adicione o seletor novo no começo da lista.

```bash
docker compose run --rm bot teste
```

Os testes cobrem score, ordem das regras de resposta, casamento de opções e o cálculo de jitter e
janela de horário — tudo que não precisa de browser.

---

## Estrutura

```
src/
  index.mjs       orquestração e o loop (intervalo, tetos, janela)
  descobrir.mjs   buscas no LinkedIn → fila
  avaliar.mjs     score de fit (compartilhado com o modo manual)
  candidatar.mjs  fluxo da Candidatura Simplificada
  formulario.mjs  preenchimento — é aqui que mora a regra de nunca inventar
  fila.mjs        fila persistente, dedupe por jobId
  browser.mjs     contexto persistente + detecção de bloqueio
  login.mjs       login manual via VNC
  teste.mjs       testes
config/           seus dados (fora do Git; os .example.json são os modelos)
data/             fila, CSV, logs, screenshots (fora do Git)
manual/           pipeline de CV sob medida
```

---

## Privacidade

`config/perfil.json`, `config/respostas.json`, `config/busca.json`, `.env` e `data/` estão no
`.gitignore`. Os `.example.json` versionados são sanitizados. **Confira antes do primeiro push:**

```bash
git status --short && git check-ignore -v config/perfil.json
```

Sua senha do LinkedIn nunca passa pelo código: você digita no browser, e o que persiste é o cookie
de sessão, dentro de um volume do Docker.

---

## Licença

MIT. Sem garantia. Você é responsável pelo uso que fizer e pelo que acontecer com a sua conta.
