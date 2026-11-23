import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DIR_CONFIG = join(RAIZ, 'config');
export const DIR_DADOS = join(RAIZ, 'data');
export const DIR_PERFIL_CHROME = join(RAIZ, '.chrome-profile');
export const DIR_SHOTS = join(DIR_DADOS, 'screenshots');

mkdirSync(DIR_DADOS, { recursive: true });
mkdirSync(DIR_SHOTS, { recursive: true });

function lerJSON(arquivo, obrigatorio = true) {
  const p = join(DIR_CONFIG, arquivo);
  if (!existsSync(p)) {
    if (!obrigatorio) return null;
    console.error(
      `\n✗ config/${arquivo} não encontrado.\n` +
        `  Copie o exemplo: cp config/${arquivo.replace('.json', '.example.json')} config/${arquivo}\n`
    );
    process.exit(1);
  }
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    console.error(`\n✗ config/${arquivo} tem JSON inválido: ${e.message}\n`);
    process.exit(1);
  }
}

const num = (v, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const bool = (v, def) => (v === undefined || v === '' ? def : String(v).toLowerCase() === 'true');

export const env = {
  modo: (process.env.MODO || 'dry').toLowerCase(),
  intervaloMinutos: num(process.env.INTERVALO_MINUTOS, 3),
  jitter: num(process.env.JITTER, 0.4),
  maxPorSessao: num(process.env.MAX_POR_SESSAO, 10),
  maxPorDia: num(process.env.MAX_POR_DIA, 15),
  pausaLongaACada: num(process.env.PAUSA_LONGA_A_CADA, 5),
  pausaLongaMinutos: num(process.env.PAUSA_LONGA_MINUTOS, 20),
  janelaHorario: process.env.JANELA_HORARIO || '',
  scoreMinimo: num(process.env.SCORE_MINIMO, 55),
  headless: bool(process.env.HEADLESS, false),
  loginTimeoutMin: num(process.env.LOGIN_TIMEOUT_MIN, 30),
};

export const ENVIA_DE_VERDADE = env.modo === 'real';

export const perfil = lerJSON('perfil.json');
export const busca = lerJSON('busca.json');
export const respostas = lerJSON('respostas.json');

// ───────────── ritmo ─────────────

/** Intervalo entre candidaturas, em ms, com jitter. Intervalo fixo é padrão de robô. */
export function intervaloComJitter() {
  const base = env.intervaloMinutos * 60_000;
  const j = Math.max(0, Math.min(0.9, env.jitter));
  const fator = 1 + (Math.random() * 2 - 1) * j;
  return Math.round(base * fator);
}

/** Pausa aleatória curta entre ações dentro de uma mesma página. */
export const pausaCurta = (min = 400, max = 1400) =>
  new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Está dentro da janela de horário configurada? */
export function dentroDaJanela(agora = new Date()) {
  if (!env.janelaHorario) return true;
  const m = env.janelaHorario.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return true;
  const minutosAgora = agora.getHours() * 60 + agora.getMinutes();
  const ini = +m[1] * 60 + +m[2];
  const fim = +m[3] * 60 + +m[4];
  return ini <= fim
    ? minutosAgora >= ini && minutosAgora <= fim
    : minutosAgora >= ini || minutosAgora <= fim; // janela que cruza a meia-noite
}

/** Quanto falta (ms) até a janela abrir de novo. */
export function msAteJanelaAbrir(agora = new Date()) {
  if (dentroDaJanela(agora)) return 0;
  const m = env.janelaHorario.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return 0;
  const alvo = new Date(agora);
  alvo.setHours(+m[1], +m[2], 0, 0);
  if (alvo <= agora) alvo.setDate(alvo.getDate() + 1);
  return alvo - agora;
}
