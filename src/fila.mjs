import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DIR_DADOS } from './config.mjs';
import { log } from './log.mjs';

const ARQ = join(DIR_DADOS, 'fila.json');

export const STATUS = {
  PENDENTE: 'pendente',
  APLICADA: 'aplicada',
  SIMULADA: 'simulada', // passou no dry-run, não enviou
  PULADA: 'pulada', // score baixo / filtro
  REVISAO: 'revisao-manual', // pergunta sem resposta
  ERRO: 'erro',
  SEM_EASY_APLY: 'sem-candidatura-simplificada',
};

function carregar() {
  if (!existsSync(ARQ)) return { itens: [], atualizadaEm: null };
  try {
    return JSON.parse(readFileSync(ARQ, 'utf8'));
  } catch (e) {
    log.aviso('fila.json corrompido, começando do zero: ' + e.message);
    return { itens: [], atualizadaEm: null };
  }
}

function salvar(fila) {
  fila.atualizadaEm = new Date().toISOString();
  // escrita atômica: evita fila.json pela metade se o container morrer no meio
  const tmp = ARQ + '.tmp';
  writeFileSync(tmp, JSON.stringify(fila, null, 2), 'utf8');
  renameSync(tmp, ARQ);
}

export function lerFila() {
  return carregar();
}

/** Adiciona vagas novas. Nunca re-enfileira um jobId que já passou por aqui. */
export function enfileirar(novas) {
  const fila = carregar();
  const vistos = new Set(fila.itens.map((i) => i.jobId));
  let adicionadas = 0;

  for (const v of novas) {
    if (!v.jobId || vistos.has(v.jobId)) continue;
    fila.itens.push({
      ...v,
      status: v.status || STATUS.PENDENTE,
      enfileiradaEm: new Date().toISOString(),
      tentativas: 0,
    });
    vistos.add(v.jobId);
    adicionadas++;
  }

  // melhores primeiro
  fila.itens.sort((a, b) => {
    if (a.status === STATUS.PENDENTE && b.status !== STATUS.PENDENTE) return -1;
    if (b.status === STATUS.PENDENTE && a.status !== STATUS.PENDENTE) return 1;
    return (b.score || 0) - (a.score || 0);
  });

  salvar(fila);
  return adicionadas;
}

export function proximaPendente() {
  const fila = carregar();
  return fila.itens.find((i) => i.status === STATUS.PENDENTE) || null;
}

export function atualizarItem(jobId, mudancas) {
  const fila = carregar();
  const item = fila.itens.find((i) => i.jobId === jobId);
  if (!item) return null;
  Object.assign(item, mudancas, { atualizadaEm: new Date().toISOString() });
  salvar(fila);
  return item;
}

export function resumo() {
  const fila = carregar();
  const por = {};
  for (const i of fila.itens) por[i.status] = (por[i.status] || 0) + 1;
  return { total: fila.itens.length, por, atualizadaEm: fila.atualizadaEm };
}

export function imprimirFila(limite = 40) {
  const fila = carregar();
  if (!fila.itens.length) {
    console.log('\nFila vazia. Rode: docker compose run --rm bot descobrir\n');
    return;
  }
  const r = resumo();
  console.log('');
  console.log('SCORE  STATUS                      VAGA @ EMPRESA');
  console.log('─'.repeat(90));
  for (const i of fila.itens.slice(0, limite)) {
    console.log(
      String(i.score ?? '').padStart(5) +
        '  ' +
        String(i.status).padEnd(27) +
        (i.titulo || '').slice(0, 45) +
        (i.empresa ? ' @ ' + i.empresa : '')
    );
    if (i.detalhe) console.log('       └─ ' + i.detalhe);
  }
  if (fila.itens.length > limite) console.log(`... e mais ${fila.itens.length - limite}`);
  console.log('');
  console.log(
    'Total ' + r.total + ' — ' + Object.entries(r.por).map(([k, v]) => k + '=' + v).join('  ')
  );
  console.log('');
}
