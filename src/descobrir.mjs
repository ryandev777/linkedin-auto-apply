import { perfil, busca, env, pausaCurta, dormir } from './config.mjs';
import { log, screenshot } from './log.mjs';
import { verificarBloqueio, rolarDevagar, primeiroQueExistir } from './browser.mjs';
import { pontuar, norm } from './avaliar.mjs';
import { enfileirar, STATUS } from './fila.mjs';

// Códigos dos filtros do LinkedIn (vão na querystring da busca)
const F_NIVEL = {
  estagio_entrada: '1,2', // interno + assistente/entry
  junior_associado: '2,3',
  pleno_senior: '4',
};
const F_REMOTO = { presencial: '1', remoto: '2', hibrido: '3' };
const F_PERIODO = { '24h': 'r86400', '7d': 'r604800', '30d': 'r2592000' };

function montarURL(b, pagina = 0) {
  const p = new URLSearchParams();
  p.set('keywords', b.palavras || '');
  if (b.local) p.set('location', b.local);
  if (b.apenasCandidaturaSimplificada !== false) p.set('f_AL', 'true');

  if (b.nivel?.length) {
    const niveis = [...new Set(b.nivel.flatMap((n) => (F_NIVEL[n] || '').split(',')))].filter(Boolean);
    if (niveis.length) p.set('f_E', niveis.join(','));
  }
  if (b.remoto?.length) {
    const wt = b.remoto.map((r) => F_REMOTO[r]).filter(Boolean);
    if (wt.length) p.set('f_WT', wt.join(','));
  }
  if (F_PERIODO[b.publicadaNasUltimas]) p.set('f_TPR', F_PERIODO[b.publicadaNasUltimas]);

  p.set('sortBy', 'DD'); // mais recentes primeiro
  if (pagina > 0) p.set('start', String(pagina * 25));

  return 'https://www.linkedin.com/jobs/search/?' + p.toString();
}

// Os seletores do LinkedIn mudam com frequência; por isso cada um é uma lista de tentativas.
const SEL_CARDS = [
  'li[data-occludable-job-id]',
  'div.job-card-container',
  'li.scaffold-layout__list-item',
  'div[data-job-id]',
];
const SEL_LISTA = ['div.scaffold-layout__list', 'ul.jobs-search__results-list', 'div.jobs-search-results-list'];

function bloqueadoPorTitulo(titulo) {
  const t = norm(titulo);
  for (const padrao of busca.bloquearTitulo || []) {
    try {
      if (new RegExp(norm(padrao), 'i').test(t)) return padrao;
    } catch {
      if (t.includes(norm(padrao))) return padrao;
    }
  }
  return null;
}

function bloqueadoPorEmpresa(empresa) {
  const e = norm(empresa);
  return (busca.bloquearEmpresa || []).find((x) => e.includes(norm(x))) || null;
}

async function coletarCards(page) {
  const lista = await primeiroQueExistir(page, SEL_LISTA, 10_000);
  if (!lista) {
    await screenshot(page, 'sem-lista-de-vagas');
    log.aviso('não achei a lista de resultados — os seletores do LinkedIn podem ter mudado');
    return [];
  }

  await rolarDevagar(page, 8); // dispara o lazy-load dos cards

  return await page.evaluate((seletores) => {
    const vistos = new Set();
    const out = [];
    for (const sel of seletores) {
      for (const el of document.querySelectorAll(sel)) {
        const link = el.querySelector('a[href*="/jobs/view/"]');
        const href = link?.getAttribute('href') || '';
        const m = href.match(/\/jobs\/view\/(\d+)/) || [];
        const jobId = el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || m[1];
        if (!jobId || vistos.has(jobId)) continue;
        vistos.add(jobId);

        const txt = (q) => el.querySelector(q)?.innerText?.trim() || '';
        out.push({
          jobId: String(jobId),
          titulo:
            txt('.job-card-list__title--link') ||
            txt('.job-card-list__title') ||
            txt('a.job-card-container__link') ||
            link?.innerText?.trim() ||
            '',
          empresa: txt('.artdeco-entity-lockup__subtitle') || txt('.job-card-container__primary-description') || '',
          local: txt('.job-card-container__metadata-wrapper') || txt('.artdeco-entity-lockup__caption') || '',
          url: 'https://www.linkedin.com/jobs/view/' + jobId + '/',
        });
      }
      if (out.length) break;
    }
    return out;
  }, SEL_CARDS);
}

/** Abre a vaga e lê a descrição completa — é o que alimenta o score. */
export async function lerDescricao(page, jobId) {
  await page.goto('https://www.linkedin.com/jobs/view/' + jobId + '/', {
    waitUntil: 'domcontentloaded',
  });
  await pausaCurta(1200, 2600);
  await verificarBloqueio(page);

  // "ver mais" expande a descrição truncada
  const verMais = await primeiroQueExistir(
    page,
    [
      'button.jobs-description__footer-button',
      'button[aria-label*="ver mais"]',
      'button[aria-label*="Click to see more"]',
      'button.show-more-less-html__button',
    ],
    3000
  );
  if (verMais) {
    try {
      await verMais.click({ timeout: 3000 });
      await pausaCurta(400, 900);
    } catch {}
  }

  const descricao = await primeiroQueExistir(
    page,
    ['div.jobs-description__content', 'div#job-details', 'div.jobs-box__html-content', 'article.jobs-description__container'],
    6000
  );

  const texto = descricao ? await descricao.innerText().catch(() => '') : '';
  const cabecalho = await primeiroQueExistir(
    page,
    ['div.job-details-jobs-unified-top-card__primary-description-container', 'div.jobs-unified-top-card__primary-description'],
    2000
  );
  const metaLocal = cabecalho ? await cabecalho.innerText().catch(() => '') : '';

  const temEasyApply = !!(await primeiroQueExistir(
    page,
    [
      'button.jobs-apply-button',
      'button[aria-label*="Candidatura simplificada"]',
      'button:has-text("Candidatura simplificada")',
      'button:has-text("Easy Apply")',
    ],
    2500
  ));

  return { texto, metaLocal, temEasyApply };
}

export async function descobrir(page) {
  log.titulo('Descobrindo vagas');
  const candidatas = [];

  for (const b of busca.buscas || []) {
    for (let pag = 0; pag < (busca.paginasPorBusca || 1); pag++) {
      const url = montarURL(b, pag);
      log.info(`busca "${b.nome}" — página ${pag + 1}`);
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await pausaCurta(2000, 4000);
      await verificarBloqueio(page);

      const cards = await coletarCards(page);
      log.dim(`   ${cards.length} vagas na página`);
      if (!cards.length) break;

      for (const c of cards) {
        const bloqT = bloqueadoPorTitulo(c.titulo);
        if (bloqT) {
          log.dim(`   ✗ "${c.titulo}" — título bloqueado (${bloqT})`);
          continue;
        }
        const bloqE = bloqueadoPorEmpresa(c.empresa);
        if (bloqE) {
          log.dim(`   ✗ "${c.titulo}" @ ${c.empresa} — empresa bloqueada`);
          continue;
        }
        candidatas.push({ ...c, busca: b.nome });
      }

      await dormir(3000 + Math.random() * 4000); // não varre páginas em rajada
    }
  }

  // dedupe entre buscas
  const unicas = [...new Map(candidatas.map((c) => [c.jobId, c])).values()];
  log.info(`${unicas.length} vagas únicas passaram pelo filtro de título. Lendo descrições...`);

  const paraFila = [];
  for (const c of unicas) {
    try {
      const { texto, metaLocal, temEasyApply } = await lerDescricao(page, c.jobId);

      if (!temEasyApply) {
        log.dim(`   ✗ ${c.titulo} — sem candidatura simplificada`);
        paraFila.push({ ...c, score: 0, status: STATUS.SEM_EASY_APLY, detalhe: 'sem Easy Apply' });
        continue;
      }

      const r = pontuar(perfil, {
        titulo: c.titulo,
        empresa: c.empresa,
        local: c.local + ' ' + metaLocal,
        texto,
      });

      const item = {
        ...c,
        score: r.score,
        prioridade: r.prioridade,
        batem: r.batem.map((x) => x.skill),
        faltam: r.faltam,
        notas: r.notas,
      };

      if (r.score < env.scoreMinimo) {
        log.dim(`   ✗ ${c.titulo} — score ${r.score} < ${env.scoreMinimo}`);
        paraFila.push({ ...item, status: STATUS.PULADA, detalhe: `score ${r.score} abaixo do mínimo` });
      } else {
        log.ok(`   ✓ ${c.titulo} @ ${c.empresa} — score ${r.score}`);
        paraFila.push({ ...item, status: STATUS.PENDENTE });
      }

      await dormir(2000 + Math.random() * 3000);
    } catch (e) {
      if (e.name === 'PrecisaDeVoce') throw e;
      log.aviso(`   ! erro lendo ${c.jobId}: ${e.message}`);
    }
  }

  const n = enfileirar(paraFila);
  log.ok(`${n} vagas novas na fila (${paraFila.filter((p) => p.status === STATUS.PENDENTE).length} pendentes de candidatura)`);
  return n;
}
