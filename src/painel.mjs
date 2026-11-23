// Gera data/painel.html a partir dos arquivos de dados.
// Página única, sem dependências e sem internet: abre direto no navegador.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIR_DADOS, env, ENVIA_DE_VERDADE, perfil } from './config.mjs';

const ler = (arq) => {
  const p = join(DIR_DADOS, arq);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
};

function parseCSV(txt) {
  const linhas = [];
  let campo = '';
  let linha = [];
  let dentro = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (dentro) {
      if (c === '"') {
        if (txt[i + 1] === '"') {
          campo += '"';
          i++;
        } else dentro = false;
      } else campo += c;
    } else if (c === '"') dentro = true;
    else if (c === ',') {
      linha.push(campo);
      campo = '';
    } else if (c === '\n') {
      linha.push(campo);
      linhas.push(linha);
      linha = [];
      campo = '';
    } else if (c !== '\r') campo += c;
  }
  if (campo || linha.length) {
    linha.push(campo);
    linhas.push(linha);
  }
  return linhas.filter((l) => l.some((x) => x !== ''));
}

function carregarCSV() {
  const txt = ler('candidaturas.csv');
  if (!txt) return [];
  const linhas = parseCSV(txt);
  if (linhas.length < 2) return [];
  const head = linhas[0];
  return linhas.slice(1).map((l) => Object.fromEntries(head.map((h, i) => [h, l[i] ?? ''])));
}

function carregarPerguntas() {
  const txt = ler('perguntas-sem-resposta.txt');
  if (!txt) return [];
  const blocos = txt.split(/\n── /).filter((b) => b.trim());
  const vistas = new Map();
  for (const b of blocos) {
    const pergunta = (b.match(/pergunta:\s*(.+)/) || [])[1]?.trim();
    const tipo = (b.match(/tipo:\s*(.+)/) || [])[1]?.trim() || '';
    const opcoes = (b.match(/opções:\s*(.+)/) || [])[1]?.trim() || '';
    const vaga = (b.split('\n')[0] || '').replace(/^.*?—\s*/, '').trim();
    if (pergunta && !vistas.has(pergunta)) vistas.set(pergunta, { pergunta, tipo, opcoes, vaga });
  }
  return [...vistas.values()];
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function gerarPainel() {
  const filaTxt = ler('fila.json');
  const fila = filaTxt ? JSON.parse(filaTxt).itens || [] : [];
  const csv = carregarCSV();
  const perguntas = carregarPerguntas();
  const contadorTxt = ler('contador.json');
  const contador = contadorTxt ? JSON.parse(contadorTxt) : { enviadas: 0, data: '—' };

  const enviadas = csv.filter((r) => r.resultado === 'aplicada');
  const simuladas = csv.filter((r) => r.resultado === 'simulada');
  const revisao = fila.filter((i) => i.status === 'revisao-manual');
  const pendentes = fila.filter((i) => i.status === 'pendente');

  const dados = { fila, csv, perguntas };

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Painel de candidaturas</title>
<style>
  :root {
    --bg: #f6f7f9; --card: #fff; --txt: #16181d; --fraco: #646b7a; --borda: #e3e6eb;
    --azul: #2d6cdf; --verde: #1c7f4e; --amarelo: #9a6700; --vermelho: #b3261e; --cinza: #6b7280;
    --sombra: 0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.1);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0f1115; --card: #171a21; --txt: #e8eaed; --fraco: #9aa3b2; --borda: #262a33;
      --azul: #6ea0ff; --verde: #4ec38a; --amarelo: #e3b341; --vermelho: #ff7b72; --cinza: #9aa3b2;
      --sombra: none;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px 64px; background: var(--bg); color: var(--txt);
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .wrap { max-width: 1100px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 32px 0 12px; }
  .sub { color: var(--fraco); font-size: 13px; margin-bottom: 20px; }
  .banner {
    padding: 14px 16px; border-radius: 10px; margin-bottom: 24px; font-weight: 600;
    border: 1px solid; display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap;
  }
  .banner.dry { background: color-mix(in srgb, var(--amarelo) 12%, transparent); border-color: var(--amarelo); color: var(--amarelo); }
  .banner.real { background: color-mix(in srgb, var(--vermelho) 12%, transparent); border-color: var(--vermelho); color: var(--vermelho); }
  .banner span { font-weight: 400; color: var(--txt); display: block; width: 100%; font-size: 13px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .card {
    background: var(--card); border: 1px solid var(--borda); border-radius: 10px;
    padding: 14px 16px; box-shadow: var(--sombra);
  }
  .card .n { font-size: 26px; font-weight: 650; line-height: 1.1; }
  .card .l { font-size: 12px; color: var(--fraco); margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--borda); border-radius: 10px; overflow: hidden; }
  th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--borda); font-size: 13.5px; vertical-align: top; }
  th { font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--fraco); font-weight: 600; background: color-mix(in srgb, var(--borda) 35%, transparent); }
  tr:last-child td { border-bottom: 0; }
  .b { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
  .b.aplicada, .b.pendente { background: color-mix(in srgb, var(--verde) 16%, transparent); color: var(--verde); }
  .b.simulada { background: color-mix(in srgb, var(--azul) 16%, transparent); color: var(--azul); }
  .b.revisao-manual { background: color-mix(in srgb, var(--amarelo) 18%, transparent); color: var(--amarelo); }
  .b.erro { background: color-mix(in srgb, var(--vermelho) 16%, transparent); color: var(--vermelho); }
  .b.pulada, .b.sem-candidatura-simplificada { background: color-mix(in srgb, var(--cinza) 16%, transparent); color: var(--cinza); }
  .score { font-variant-numeric: tabular-nums; font-weight: 650; }
  .fraco { color: var(--fraco); }
  a { color: var(--azul); }
  .filtros { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
  .filtros button {
    font: inherit; font-size: 12.5px; padding: 5px 11px; border-radius: 999px; cursor: pointer;
    border: 1px solid var(--borda); background: var(--card); color: var(--txt);
  }
  .filtros button[aria-pressed="true"] { background: var(--azul); border-color: var(--azul); color: #fff; }
  .vazio { padding: 28px 16px; text-align: center; color: var(--fraco); background: var(--card); border: 1px dashed var(--borda); border-radius: 10px; font-size: 14px; }
  .nota { font-size: 13px; color: var(--fraco); margin-top: 8px; }
  code { background: color-mix(in srgb, var(--borda) 45%, transparent); padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
  @media (max-width: 620px) { .esconder-mobile { display: none; } body { padding: 16px 12px 48px; } }
</style>
</head>
<body>
<div class="wrap">

  <h1>Painel de candidaturas</h1>
  <div class="sub">${esc(perfil.nome)} · gerado em ${new Date().toLocaleString('pt-BR')}</div>

  <div class="banner ${ENVIA_DE_VERDADE ? 'real' : 'dry'}">
    ${ENVIA_DE_VERDADE
      ? 'MODO REAL — as candidaturas estão sendo enviadas de verdade'
      : 'MODO DRY — nenhuma candidatura foi enviada'}
    <span>${ENVIA_DE_VERDADE
      ? `Teto de ${env.maxPorDia}/dia. Hoje: ${contador.enviadas}. Para parar: <code>docker compose down</code>.`
      : 'O bot percorre o formulário inteiro e descarta antes de enviar. Para valer, troque <code>MODO=real</code> no <code>.env</code>.'}</span>
  </div>

  <div class="cards">
    <div class="card"><div class="n" style="color:var(--verde)">${enviadas.length}</div><div class="l">enviadas de verdade</div></div>
    <div class="card"><div class="n" style="color:var(--azul)">${simuladas.length}</div><div class="l">simuladas (dry-run)</div></div>
    <div class="card"><div class="n">${pendentes.length}</div><div class="l">na fila</div></div>
    <div class="card"><div class="n" style="color:var(--amarelo)">${revisao.length}</div><div class="l">revisão manual</div></div>
    <div class="card"><div class="n fraco">${fila.length}</div><div class="l">vagas avaliadas</div></div>
  </div>

  <h2>Candidaturas</h2>
  <div id="tabela-csv"></div>
  <p class="nota">
    A fonte da verdade é o próprio LinkedIn:
    <a href="https://www.linkedin.com/my-items/saved-jobs/?cardType=APPLIED" target="_blank" rel="noopener">ver minhas candidaturas lá</a>.
    O que está aqui é o que o bot registrou.
  </p>

  <h2>Fila de vagas</h2>
  <div class="filtros" id="filtros"></div>
  <div id="tabela-fila"></div>

  <h2>Perguntas que o bot não soube responder</h2>
  <div id="tabela-perguntas"></div>
  <p class="nota">Cada uma dessas derrubou uma candidatura para revisão manual. Responder em <code>config/respostas.json</code> destrava as próximas.</p>

</div>

<script>
const D = ${JSON.stringify(dados)};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const badge = s => '<span class="b ' + esc(s) + '">' + esc(s) + '</span>';
const vazio = t => '<div class="vazio">' + t + '</div>';

// ── candidaturas ──
const tc = document.getElementById('tabela-csv');
if (!D.csv.length) {
  tc.innerHTML = vazio('Nenhuma candidatura registrada ainda. Rode <code>docker compose run --rm bot aplicar</code>.');
} else {
  tc.innerHTML = '<table><thead><tr><th>Quando</th><th>Vaga</th><th class="esconder-mobile">Empresa</th><th>Score</th><th>Resultado</th><th class="esconder-mobile">Detalhe</th></tr></thead><tbody>' +
    D.csv.slice().reverse().map(r =>
      '<tr><td class="fraco">' + esc(r.data) + '<br>' + esc(r.hora) + '</td>' +
      '<td>' + (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.vaga) + '</a>' : esc(r.vaga)) + '</td>' +
      '<td class="esconder-mobile">' + esc(r.empresa) + '</td>' +
      '<td class="score">' + esc(r.score) + '</td>' +
      '<td>' + badge(r.resultado) + '</td>' +
      '<td class="esconder-mobile fraco">' + esc(r.detalhe) + '</td></tr>'
    ).join('') + '</tbody></table>';
}

// ── fila ──
const tf = document.getElementById('tabela-fila');
const fl = document.getElementById('filtros');
const contagem = {};
for (const i of D.fila) contagem[i.status] = (contagem[i.status] || 0) + 1;
let filtro = 'todos';

function pintarFila() {
  const itens = filtro === 'todos' ? D.fila : D.fila.filter(i => i.status === filtro);
  if (!itens.length) { tf.innerHTML = vazio('Nada aqui.'); return; }
  tf.innerHTML = '<table><thead><tr><th>Score</th><th>Vaga</th><th class="esconder-mobile">Empresa</th><th class="esconder-mobile">Local</th><th>Status</th><th class="esconder-mobile">Motivo</th></tr></thead><tbody>' +
    itens.map(i =>
      '<tr><td class="score">' + esc(i.score ?? '') + '</td>' +
      '<td>' + (i.url ? '<a href="' + esc(i.url) + '" target="_blank" rel="noopener">' + esc(i.titulo) + '</a>' : esc(i.titulo)) + '</td>' +
      '<td class="esconder-mobile">' + esc(i.empresa) + '</td>' +
      '<td class="esconder-mobile fraco">' + esc(i.local) + '</td>' +
      '<td>' + badge(i.status) + '</td>' +
      '<td class="esconder-mobile fraco">' + esc(i.detalhe || '') + '</td></tr>'
    ).join('') + '</tbody></table>';
}

fl.innerHTML = ['todos', ...Object.keys(contagem)].map(s =>
  '<button data-f="' + esc(s) + '" aria-pressed="' + (s === 'todos') + '">' + esc(s) +
  ' (' + (s === 'todos' ? D.fila.length : contagem[s]) + ')</button>'
).join('');
fl.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  filtro = b.dataset.f;
  [...fl.querySelectorAll('button')].forEach(x => x.setAttribute('aria-pressed', x === b));
  pintarFila();
});
pintarFila();

// ── perguntas ──
const tp = document.getElementById('tabela-perguntas');
if (!D.perguntas.length) {
  tp.innerHTML = vazio('Nenhuma pendência. Tudo que apareceu, o bot soube responder.');
} else {
  tp.innerHTML = '<table><thead><tr><th>Pergunta</th><th>Tipo</th><th class="esconder-mobile">Opções</th><th class="esconder-mobile">Vaga</th></tr></thead><tbody>' +
    D.perguntas.map(p =>
      '<tr><td>' + esc(p.pergunta) + '</td><td class="fraco">' + esc(p.tipo) + '</td>' +
      '<td class="esconder-mobile fraco">' + esc(p.opcoes) + '</td>' +
      '<td class="esconder-mobile fraco">' + esc(p.vaga) + '</td></tr>'
    ).join('') + '</tbody></table>';
}
</script>
</body>
</html>`;

  const destino = join(DIR_DADOS, 'painel.html');
  writeFileSync(destino, html, 'utf8');
  return { destino, enviadas: enviadas.length, simuladas: simuladas.length, fila: fila.length };
}

// permite rodar direto, fora do container: node src/painel.mjs
if (process.argv[1] && process.argv[1].endsWith('painel.mjs')) {
  const r = gerarPainel();
  console.log(`✓ painel gerado: ${r.destino}`);
  console.log(`  ${r.enviadas} enviadas · ${r.simuladas} simuladas · ${r.fila} vagas na fila`);
}
