#!/usr/bin/env node
// Pipeline MANUAL: você cola a descrição da vaga, ele pontua e gera um CV adaptado.
// Serve pras vagas boas (score alto) em que vale a pena mandar CV sob medida,
// e pras vagas que NÃO são "candidatura simplificada" — onde o bot não entra.
//
// Uso: node manual/vagas.mjs <comando>

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pontuar, norm, VALOR } from '../src/avaliar.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');
const DIR_VAGAS = join(AQUI, 'vagas');
const DIR_SAIDA = join(RAIZ, 'saida');
const ARQ_PERFIL = join(RAIZ, 'config', 'perfil.json');
const TRACKER = join(RAIZ, 'saida', 'candidaturas-manuais.csv');

const hoje = () => new Date().toISOString().slice(0, 10);

function addDias(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const slugify = (s) =>
  norm(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

function carregarPerfil() {
  if (!existsSync(ARQ_PERFIL)) {
    console.error('✗ config/perfil.json não encontrado.');
    process.exit(1);
  }
  return JSON.parse(readFileSync(ARQ_PERFIL, 'utf8'));
}

// ───────────────────────────── vagas ─────────────────────────────

function lerVaga(arquivo) {
  const bruto = readFileSync(arquivo, 'utf8');
  const meta = {};
  let corpo = bruto;
  const fm = bruto.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fm) {
    for (const linha of fm[1].split(/\r?\n/)) {
      const mm = linha.match(/^\s*([A-Za-z_]+)\s*:\s*(.*)$/);
      if (mm) meta[mm[1].trim()] = mm[2].trim();
    }
    corpo = fm[2];
  }
  const slug = arquivo.split(/[\\/]/).pop().replace(/\.md$/i, '');
  return { slug, arquivo, meta, corpo };
}

const paraAvaliar = (v) => ({
  titulo: v.meta.vaga,
  empresa: v.meta.empresa,
  local: v.meta.local,
  texto: v.corpo,
});

function listarVagas() {
  if (!existsSync(DIR_VAGAS)) return [];
  return readdirSync(DIR_VAGAS)
    .filter((f) => /\.md$/i.test(f) && !/^_/.test(f))
    .map((f) => lerVaga(join(DIR_VAGAS, f)));
}

// ───────────────────────────── tracker ─────────────────────────────

const COLS = [
  'slug',
  'empresa',
  'vaga',
  'url',
  'score',
  'prioridade',
  'status',
  'criada_em',
  'enviada_em',
  'followup_em',
  'notas',
];

const csvEsc = (v) => {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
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

function lerTracker() {
  if (!existsSync(TRACKER)) return [];
  const linhas = parseCSV(readFileSync(TRACKER, 'utf8'));
  if (!linhas.length) return [];
  const head = linhas[0];
  return linhas.slice(1).map((l) => {
    const o = {};
    head.forEach((h, i) => (o[h] = l[i] ?? ''));
    return o;
  });
}

function upsertTracker(reg) {
  mkdirSync(DIR_SAIDA, { recursive: true });
  const rows = lerTracker();
  const i = rows.findIndex((r) => r.slug === reg.slug);
  if (i === -1) rows.push({ ...reg });
  else rows[i] = { ...rows[i], ...reg };
  writeFileSync(
    TRACKER,
    [COLS.join(','), ...rows.map((r) => COLS.map((c) => csvEsc(r[c])).join(','))].join('\n') + '\n',
    'utf8'
  );
}

// ───────────────────────────── geração ─────────────────────────────

function escolherBullets(perfil, res, limite = 4) {
  const alvo = new Set([...res.reqs, ...res.batem.map((b) => b.skill)]);
  const todos = [];
  for (const exp of perfil.experiencias) {
    for (const b of exp.bullets) {
      todos.push({ ...b, hits: (b.tags || []).filter((t) => alvo.has(t)).length });
    }
  }
  const ordenado = todos.sort((a, b) => b.hits - a.hits);
  const comHit = ordenado.filter((b) => b.hits > 0).slice(0, limite);
  return comHit.length >= 2 ? comHit : ordenado.slice(0, limite);
}

function escolherProjetos(perfil, res, limite = 3) {
  const alvo = new Set(res.reqs);
  return [...perfil.projetos]
    .map((p) => ({ ...p, hits: (p.tags || []).filter((t) => alvo.has(t)).length }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limite);
}

function gerarCV(perfil, vaga, res) {
  const c = perfil.contato;
  const topSkills = res.batem.sort((a, b) => VALOR[b.nivel] - VALOR[a.nivel]).map((b) => b.skill);
  const L = [];

  L.push('# ' + perfil.nome, '');
  L.push('**' + (vaga.meta.vaga || perfil.titulo) + '**', '');
  L.push([perfil.localizacao, c.email, c.telefone, c.linkedin, c.github].filter(Boolean).join(' • '), '');

  L.push('## Resumo', '');
  const fortes = res.batem.filter((b) => b.nivel !== 'familiar').map((b) => b.skill);
  L.push(perfil.resumo + (fortes.length ? ' Aderência direta a esta vaga em: ' + fortes.slice(0, 8).join(', ') + '.' : ''));
  L.push('');

  L.push('## Experiência');
  const alvo = new Set(res.reqs);
  for (const exp of perfil.experiencias) {
    const bullets = [...exp.bullets]
      .map((b) => ({ ...b, hits: (b.tags || []).filter((t) => alvo.has(t)).length }))
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 4);
    L.push('', '### ' + exp.cargo + ' — ' + exp.empresa, '*' + exp.periodo + ' · ' + exp.local + '*', '');
    for (const b of bullets) L.push('- ' + b.texto);
  }

  L.push('', '## Projetos');
  for (const p of escolherProjetos(perfil, res)) {
    L.push('', '### ' + p.nome, p.descricao, '', '**Stack:** ' + p.stack.join(', '));
  }

  L.push('', '## Habilidades', '');
  if (topSkills.length) L.push('**Diretamente pedidas nesta vaga:** ' + topSkills.join(', '), '');
  L.push(
    '**Demais:** ' +
      [...perfil.skills.core, ...perfil.skills.fortes, ...perfil.skills.familiar]
        .filter((s) => !topSkills.includes(s))
        .join(', ')
  );

  L.push('', '## Educação', '');
  for (const e of perfil.educacao) L.push('- ' + e.curso + ' — ' + e.instituicao + ' (' + e.periodo + ')');

  if (res.faltam.length) {
    L.push(
      '',
      '---',
      '',
      '<!-- LACUNAS: a vaga pede e você não tem: ' +
        res.faltam.join(', ') +
        '. Decida se vale citar estudo em andamento. Não invente experiência. -->'
    );
  }

  return L.join('\n') + '\n';
}

function gerarCarta(perfil, vaga, res) {
  const empresa = vaga.meta.empresa || '[EMPRESA]';
  const cargo = vaga.meta.vaga || '[CARGO]';
  const bullets = escolherBullets(perfil, res, 3);
  const fortes = res.batem.filter((b) => b.nivel !== 'familiar').map((b) => b.skill);

  return `# Carta de apresentação — ${empresa}

Olá, equipe da ${empresa}!

Me chamo ${perfil.nome.split(' ').slice(0, 2).join(' ')}, sou desenvolvedor full stack em ${perfil.localizacao} e vi a vaga de **${cargo}**.
O que me chamou atenção foi ${vaga.meta.motivo || '[1 FRASE SUA: o que dessa empresa/produto te interessa — é o que o recrutador lê de verdade]'}.

Hoje eu ${perfil.pitch || '[DESCREVA EM UMA FRASE O QUE VOCÊ FAZ HOJE — veja "pitch" no perfil.json]'}${
    fortes.length ? ', com ' + fortes.slice(0, 5).join(', ') : ''
  }. Pontos que falam direto com o que vocês pedem:

${bullets.map((b) => '- ' + b.texto).join('\n')}

${
  res.faltam.length
    ? 'Sobre o que vocês citam e eu ainda não usei em produção (' +
      res.faltam.slice(0, 4).join(', ') +
      '): [AJUSTE — diga o que está estudando, ou corte esta frase.]\n'
    : ''
}
Fico à disposição para conversar.

${perfil.nome}
${perfil.contato.email} • ${perfil.contato.telefone}
`;
}

function gerarRespostas(perfil, vaga, res) {
  return `# Respostas para o formulário — ${vaga.meta.empresa || vaga.slug}

**Pretensão salarial:** [ R$ ____ ] ← defina antes de aplicar, não na hora
**Disponibilidade de início:** [ imediata / 30 dias ]
**Modelo:** remoto; presencial/híbrido só em ${perfil.localizacao}
**Inglês:** [ seja exato — isso é testado ]
**Anos de experiência:** desde abr/2025 (estágio → efetivado como Júnior)

## "Por que você quer trabalhar aqui?"
[1-2 frases específicas sobre a empresa. Se você não consegue escrever isso, talvez não valha aplicar.]

## "Fale sobre um desafio técnico"
${escolherBullets(perfil, res, 1).map((b) => b.texto).join(' ')}

Estrutura: contexto → problema → o que você fez → resultado.

### Requisitos que você NÃO tem (${res.faltam.length})
${res.faltam.length ? res.faltam.map((f) => '- ' + f).join('\n') : '- nenhum detectado'}

Não invente. "Não usei em produção, mas [o que fez de parecido]" funciona melhor.
`;
}

// ───────────────────────────── comandos ─────────────────────────────

function cmdNova(args) {
  const titulo = args.join(' ').trim();
  if (!titulo) {
    console.error('uso: node manual/vagas.mjs nova "Desenvolvedor Backend Node - Acme"');
    process.exit(1);
  }
  mkdirSync(DIR_VAGAS, { recursive: true });
  const slug = slugify(titulo);
  const arq = join(DIR_VAGAS, slug + '.md');
  if (existsSync(arq)) {
    console.log('já existe: manual/vagas/' + slug + '.md');
    return;
  }
  writeFileSync(
    arq,
    `---\nempresa: \nvaga: ${titulo}\nurl: \nlocal: \nmotivo: \n---\n\nCOLE AQUI A DESCRIÇÃO COMPLETA DA VAGA.\n`,
    'utf8'
  );
  console.log('criado: manual/vagas/' + slug + '.md');
}

function cmdScore() {
  const perfil = carregarPerfil();
  const vagas = listarVagas();
  if (!vagas.length) {
    console.log('Nenhuma vaga. Crie com: node manual/vagas.mjs nova "Título"');
    return;
  }
  const res = vagas.map((v) => ({ v, r: pontuar(perfil, paraAvaliar(v)) })).sort((a, b) => b.r.score - a.r.score);

  console.log('');
  console.log('  # SCORE  PRIOR.     VAGA / EMPRESA');
  console.log('  ' + '─'.repeat(76));
  res.forEach(({ v, r }, i) => {
    console.log(
      String(i + 1).padStart(3) +
        ' ' +
        String(r.score).padStart(5) +
        '  ' +
        r.prioridade.padEnd(10) +
        ' ' +
        (v.meta.vaga || v.slug) +
        (v.meta.empresa ? ' @ ' + v.meta.empresa : '')
    );
    console.log('              batem: ' + (r.batem.map((b) => b.skill).join(', ') || '—'));
    if (r.faltam.length) console.log('              faltam: ' + r.faltam.join(', '));
    if (r.notas.length) console.log('              ' + r.notas.join(' | '));
    console.log('');
  });

  for (const { v, r } of res) {
    upsertTracker({
      slug: v.slug,
      empresa: v.meta.empresa || '',
      vaga: v.meta.vaga || v.slug,
      url: v.meta.url || '',
      score: r.score,
      prioridade: r.prioridade,
      status: 'nova',
      criada_em: hoje(),
      enviada_em: '',
      followup_em: '',
      notas: '',
    });
  }
  console.log('Tracker: saida/candidaturas-manuais.csv');
}

function cmdGerar(args) {
  const perfil = carregarPerfil();
  const forcar = args.includes('--force');
  const alvo = args.filter((a) => !a.startsWith('--'))[0];
  let vagas = listarVagas();
  if (alvo) vagas = vagas.filter((v) => v.slug === alvo);
  if (!vagas.length) {
    console.error('vaga não encontrada. use: node manual/vagas.mjs gerar <slug>');
    process.exit(1);
  }

  for (const v of vagas) {
    const r = pontuar(perfil, paraAvaliar(v));
    if ((r.descartar || r.score === 0) && !forcar) {
      console.log('— pulando ' + v.slug + ' (score 0 — use --force)');
      continue;
    }
    const dir = join(DIR_SAIDA, v.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'cv.md'), gerarCV(perfil, v, r), 'utf8');
    writeFileSync(join(dir, 'carta.md'), gerarCarta(perfil, v, r), 'utf8');
    writeFileSync(join(dir, 'respostas.md'), gerarRespostas(perfil, v, r), 'utf8');
    upsertTracker({ slug: v.slug, status: 'gerada', score: r.score, prioridade: r.prioridade });
    console.log('✓ saida/' + v.slug + '/  score ' + r.score);
  }
}

const STATUS_VALIDOS = ['nova', 'gerada', 'enviada', 'respondeu', 'entrevista', 'teste', 'oferta', 'recusada', 'sem-resposta'];

function cmdStatus(args) {
  const perfil = carregarPerfil();
  const [slug, status, ...resto] = args;
  if (!slug || !status || !STATUS_VALIDOS.includes(status)) {
    console.error('uso: node manual/vagas.mjs status <slug> <' + STATUS_VALIDOS.join('|') + '> [nota]');
    process.exit(1);
  }
  const reg = { slug, status };
  if (status === 'enviada') {
    reg.enviada_em = hoje();
    reg.followup_em = addDias(hoje(), perfil.followUpDias || 7);
  }
  if (resto.length) reg.notas = resto.join(' ');
  upsertTracker(reg);
  console.log('✓ ' + slug + ' → ' + status + (reg.followup_em ? ' (follow-up ' + reg.followup_em + ')' : ''));
}

function cmdFollow() {
  const rows = lerTracker();
  const pend = rows.filter((r) => r.status === 'enviada' && r.followup_em && r.followup_em <= hoje());
  if (!pend.length) console.log('Nenhum follow-up vencido. 👍');
  else {
    console.log('\nFOLLOW-UP VENCIDO (' + pend.length + '):');
    for (const r of pend) {
      console.log('  • ' + r.vaga + (r.empresa ? ' @ ' + r.empresa : '') + ' — enviada ' + r.enviada_em);
      if (r.url) console.log('    ' + r.url);
    }
  }
  const por = {};
  for (const r of rows) por[r.status] = (por[r.status] || 0) + 1;
  console.log('\nFunil: ' + Object.entries(por).map(([k, v]) => k + '=' + v).join('  ') + '\n');
}

function ajuda() {
  console.log(`
Pipeline manual (CV sob medida) — complemento do bot

  node manual/vagas.mjs nova "Título - Empresa"   cria o arquivo pra colar a descrição
  node manual/vagas.mjs score                     pontua todas
  node manual/vagas.mjs gerar <slug>              gera CV adaptado + carta + respostas
  node manual/vagas.mjs status <slug> enviada     marca e agenda follow-up
  node manual/vagas.mjs follow                    follow-ups vencidos

Usa o mesmo config/perfil.json e o mesmo score do bot (src/avaliar.mjs).
`);
}

const [cmd, ...args] = process.argv.slice(2);
({ nova: cmdNova, score: cmdScore, gerar: cmdGerar, status: cmdStatus, follow: cmdFollow }[cmd] || ajuda)(args);
