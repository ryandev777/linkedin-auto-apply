import { appendFileSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR_DADOS, DIR_SHOTS } from './config.mjs';

const ARQ_LOG = join(DIR_DADOS, 'bot.log');
const ARQ_CSV = join(DIR_DADOS, 'candidaturas.csv');
const ARQ_PERGUNTAS = join(DIR_DADOS, 'perguntas-sem-resposta.txt');
const ARQ_CONTADOR = join(DIR_DADOS, 'contador.json');

const CORES = { info: '\x1b[0m', ok: '\x1b[32m', aviso: '\x1b[33m', erro: '\x1b[31m', dim: '\x1b[2m' };

function escrever(nivel, msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const linha = `[${ts}] ${nivel.toUpperCase().padEnd(5)} ${msg}`;
  console.log((CORES[nivel] || '') + linha + '\x1b[0m');
  try {
    appendFileSync(ARQ_LOG, linha + '\n', 'utf8');
  } catch {}
}

export const log = {
  info: (m) => escrever('info', m),
  ok: (m) => escrever('ok', m),
  aviso: (m) => escrever('aviso', m),
  erro: (m) => escrever('erro', m),
  dim: (m) => escrever('dim', m),
  titulo: (m) => {
    console.log('');
    escrever('info', '── ' + m + ' ' + '─'.repeat(Math.max(0, 60 - m.length)));
  },
};

// ───────────── CSV do funil ─────────────

const COLS = [
  'data',
  'hora',
  'job_id',
  'empresa',
  'vaga',
  'local',
  'score',
  'resultado',
  'perguntas_respondidas',
  'detalhe',
  'url',
];

function esc(v) {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function registrarCSV(reg) {
  if (!existsSync(ARQ_CSV)) {
    writeFileSync(ARQ_CSV, COLS.join(',') + '\n', 'utf8');
  }
  const agora = new Date();
  const linha = {
    data: agora.toISOString().slice(0, 10),
    hora: agora.toTimeString().slice(0, 8),
    ...reg,
  };
  appendFileSync(ARQ_CSV, COLS.map((c) => esc(linha[c])).join(',') + '\n', 'utf8');
}

/** Pergunta que o bot não soube responder — é daqui que você alimenta respostas.json. */
export function registrarPerguntaDesconhecida(rotulo, tipo, vaga, opcoes = []) {
  const bloco =
    `\n── ${new Date().toISOString().slice(0, 19)} — ${vaga}\n` +
    `tipo: ${tipo}\n` +
    `pergunta: ${rotulo}\n` +
    (opcoes.length ? `opções: ${opcoes.join(' | ')}\n` : '') +
    `sugestão para config/respostas.json:\n` +
    `  { "quando": "${rotulo.toLowerCase().slice(0, 40).replace(/[^a-z0-9à-ú ]/gi, '').trim()}", "valor": "?" }\n`;
  try {
    appendFileSync(ARQ_PERGUNTAS, bloco, 'utf8');
  } catch {}
}

// ───────────── contador diário ─────────────

export function lerContador() {
  const hoje = new Date().toISOString().slice(0, 10);
  if (!existsSync(ARQ_CONTADOR)) return { data: hoje, enviadas: 0 };
  try {
    const c = JSON.parse(readFileSync(ARQ_CONTADOR, 'utf8'));
    return c.data === hoje ? c : { data: hoje, enviadas: 0 };
  } catch {
    return { data: hoje, enviadas: 0 };
  }
}

export function incrementarContador() {
  const c = lerContador();
  c.enviadas += 1;
  writeFileSync(ARQ_CONTADOR, JSON.stringify(c), 'utf8');
  return c;
}

// ───────────── screenshot ─────────────

export async function screenshot(page, nome) {
  const arq = join(DIR_SHOTS, `${Date.now()}-${nome.replace(/[^a-z0-9-]/gi, '_')}.png`);
  try {
    await page.screenshot({ path: arq, fullPage: false });
    log.dim('   screenshot: data/screenshots/' + arq.split(/[\\/]/).pop());
  } catch {}
  return arq;
}
