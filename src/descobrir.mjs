import { perfil, busca, env, pausaCurta, dormir } from './config.mjs';
import { log, screenshot } from './log.mjs';
import { verificarBloqueio, esperarHidratacao } from './browser.mjs';
import { pontuar, norm, pareceIngles } from './avaliar.mjs';
import { enfileirar, STATUS } from './fila.mjs';

// Códigos dos filtros do LinkedIn (vão na querystring da busca)
const F_NIVEL = {
  estagio_entrada: '1,2',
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

  p.set('sortBy', 'DD');
  if (pagina > 0) p.set('start', String(pagina * 25));

  return 'https://www.linkedin.com/jobs/search/?' + p.toString();
}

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

/**
 * Rola o container da lista até parar de carregar vagas novas.
 * A lista é virtualizada: sem isso, só os primeiros cards existem no DOM.
 */
async function rolarLista(page) {
  return await page.evaluate(async () => {
    const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
    const marcaCard = /Candidatura simplificada|Easy Apply/;

    const contar = () =>
      [...document.querySelectorAll('div,span,p')].filter((e) => marcaCard.test(e.textContent || '')).length;

    // acha o elemento rolável que contém a lista
    const base = [...document.querySelectorAll('div,span,p')].find((e) => marcaCard.test(e.textContent || ''));
    let box = base?.parentElement;
    while (box && box !== document.body) {
      const s = getComputedStyle(box);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && box.scrollHeight > box.clientHeight + 50) break;
      box = box.parentElement;
    }
    const alvo = box && box !== document.body ? box : document.scrollingElement;

    let anterior = -1;
    let estaveis = 0;
    for (let i = 0; i < 30 && estaveis < 3; i++) {
      alvo.scrollTop += 700;
      await dormir(600);
      const n = contar();
      if (n === anterior) estaveis++;
      else estaveis = 0;
      anterior = n;
    }
    alvo.scrollTop = 0;
    await dormir(600);
    return true;
  });
}

/**
 * Marca cada card da lista com data-bot-card e devolve título/empresa/local.
 *
 * Por que por texto e não por seletor: o LinkedIn passou a usar classes CSS
 * com nome gerado (cfsj5c, cfskdg…) que mudam a cada deploy, e os cards são
 * <div> sem href, sem role e sem data-id. O ID da vaga NÃO está no DOM da
 * lista — só no estado interno do React. A única âncora estável é o texto
 * "Candidatura simplificada", e o id vem depois, da URL, ao clicar.
 */
async function marcarCards(page) {
  return await page.evaluate(() => {
    const marca = /Candidatura simplificada|Easy Apply/;

    const contem = [...document.querySelectorAll('div,span,p')].filter((e) => marca.test(e.textContent || ''));
    // só os mais internos: os ancestrais também "contêm" o texto
    const internos = contem.filter((e) => !contem.some((o) => o !== e && e.contains(o)));

    const cards = [];
    const jaMarcados = new Set();
    let n = 0;

    for (const interno of internos) {
      // sobe até o bloco do card: 3+ linhas, largura de coluna lateral
      let el = interno;
      let card = null;
      for (let i = 0; i < 9 && el; i++) {
        const linhas = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        const r = el.getBoundingClientRect();
        if (linhas.length >= 3 && r.width > 200 && r.width < 700 && r.height > 60) {
          card = el;
          break;
        }
        el = el.parentElement;
      }
      if (!card || jaMarcados.has(card)) continue;
      jaMarcados.add(card);

      let linhas = (card.innerText || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .filter((s) => !/^(salvar|save|dispensar|dismiss|×|visto|promovido|promoted)$/i.test(s));

      // o card selecionado repete o título numa linha de acessibilidade
      // ("Selecionada, X (vaga verificada)"): tira a duplicata
      if (linhas.length > 1) {
        const a = norm0(linhas[0]);
        const b = norm0(linhas[1]);
        if (a.includes(b) || b.includes(a)) linhas = linhas.slice(1);
      }
      // "Empresa • Local" às vezes vem numa linha só
      if (linhas[1] && linhas[1].includes('•')) {
        const [emp, ...resto] = linhas[1].split('•').map((s) => s.trim());
        linhas = [linhas[0], emp, resto.join(' • '), ...linhas.slice(2)];
      }

      const idx = String(n++);
      card.setAttribute('data-bot-card', idx);
      cards.push({
        idx,
        titulo: (linhas[0] || '').replace(/\s*\(vaga verificada\)\s*$/i, '').trim(),
        empresa: linhas[1] || '',
        local: linhas[2] || '',
      });
    }

    function norm0(s) {
      return String(s)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, '')
        .trim();
    }

    return cards;
  });
}

/** Clica no card e lê o id (pela URL) e a descrição (pelo painel de detalhe). */
async function abrirCard(page, idx) {
  const alvo = page.locator(`[data-bot-card="${idx}"]`).first();
  // Centralizar via JS em vez de scrollIntoViewIfNeeded: a lista é
  // virtualizada e re-renderiza sozinha, e o helper do Playwright desiste
  // justamente aí, deixando o clique cair num elemento fora da viewport.
  await alvo.evaluate((el) => el.scrollIntoView({ block: 'center' })).catch(() => {});
  await pausaCurta(400, 1000);

  const antes = (page.url().match(/currentJobId=(\d+)/) || [])[1];
  const tituloAntes = await page.title().catch(() => '');

  // o card às vezes fica coberto por overlay ou é re-renderizado no meio do
  // caminho; o clique forçado resolve e não muda o que acontece na página
  try {
    await alvo.click({ timeout: 8000 });
  } catch {
    try {
      await alvo.click({ timeout: 5000, force: true });
    } catch {
      // último recurso: clique via JS, que não depende de viewport nem de
      // o elemento estar livre de sobreposição
      await alvo.evaluate((el) => el.click());
    }
  }

  // espera a URL E o <title> trocarem — é de lá que saem cargo e empresa
  for (let i = 0; i < 25; i++) {
    await dormir(400);
    const agora = (page.url().match(/currentJobId=(\d+)/) || [])[1];
    const tituloAgora = await page.title().catch(() => '');
    if (agora && agora !== antes && tituloAgora && tituloAgora !== tituloAntes) break;
  }
  await pausaCurta(900, 1800);

  const jobId = (page.url().match(/currentJobId=(\d+)/) || [])[1] || null;
  const detalhe = await lerDetalhe(page);
  return { jobId, ...detalhe };
}

/**
 * Lê cargo, empresa, local, descrição e presença do botão de candidatura da
 * vaga que está aberta — serve tanto para o painel de detalhe da busca quanto
 * para uma página /jobs/view/ aberta direto.
 */
async function lerDetalhe(page) {
  return await page.evaluate(() => {
    const corpo = document.body.innerText || '';
    const m = corpo.match(/Sobre a vaga([\s\S]*?)(?:Sobre a empresa|Vagas semelhantes|$)/);
    const texto = m ? m[1].trim() : corpo.slice(0, 8000);
    const botao = !!document.querySelector(
      '[data-view-name="job-apply-button"], button[aria-label*="candidatura simplificada" i]'
    );

    // Título e empresa vêm do <title> da página, que o LinkedIn mantém no
    // formato "Cargo | Empresa | LinkedIn".
    // Não use querySelector('h1'): o primeiro h1 do documento é o contador de
    // notificações da barra de navegação ("0 notificação"), não o da vaga.
    // E não conte linhas do card: salário e selos deslocam tudo.
    let titulo = '';
    let empresa = '';
    const partes = (document.title || '').split('|').map((s) => s.trim()).filter(Boolean);
    if (partes.length >= 2 && !/^(vagas|jobs|linkedin)$/i.test(partes[0])) {
      // o último pedaço é sempre "LinkedIn" e o penúltimo é a empresa; o cargo
      // é todo o resto, porque há títulos de vaga que contêm "|"
      // ("Mid-level Software Engineer | Professional Services Engineering")
      const semMarca = partes[partes.length - 1].toLowerCase() === 'linkedin' ? partes.slice(0, -1) : partes;
      if (semMarca.length >= 2) {
        empresa = semMarca[semMarca.length - 1];
        titulo = semMarca.slice(0, -1).join(' | ');
      } else {
        titulo = semMarca[0] || '';
      }
      titulo = titulo.replace(/\s*\(vaga verificada\)\s*/i, '').trim();
    }

    // Local: a linha com "•" dentro do bloco que contém o botão de candidatura
    let local = '';
    const btn = document.querySelector('[data-view-name="job-apply-button"]');
    const cabecalho = btn?.closest('div')?.parentElement?.parentElement;
    if (cabecalho) {
      const linha = (cabecalho.innerText || '')
        .split('\n')
        .map((s) => s.trim())
        .find((s) => s.includes('•'));
      if (linha) {
        const p = linha.split('•').map((s) => s.trim());
        if (!empresa) empresa = p[0] || '';
        local = p.slice(1).join(' • ').replace(/\s*·.*$/, '').trim();
      }
    }

    return { texto: texto.slice(0, 12000), temEasyApply: botao, titulo, empresa, local };
  });
}

/**
 * Adiciona vagas à fila a partir de URLs — por exemplo as dos e-mails de
 * alerta do LinkedIn. Passam pelos mesmos filtros e pelo mesmo score das
 * vagas descobertas pela busca.
 */
export async function adicionarPorUrl(page, urls) {
  log.titulo(`Adicionando ${urls.length} vaga(s) por URL`);
  const paraFila = [];

  for (const bruta of urls) {
    const jobId = (String(bruta).match(/\/jobs\/view\/(\d+)/) ||
      String(bruta).match(/currentJobId=(\d+)/) ||
      String(bruta).match(/^(\d{6,})$/) || [])[1];

    if (!jobId) {
      log.aviso(`   ✗ não achei o id da vaga em: ${String(bruta).slice(0, 70)}`);
      continue;
    }

    const url = 'https://www.linkedin.com/jobs/view/' + jobId + '/';
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await esperarHidratacao(page);
      await verificarBloqueio(page);

      const d = await lerDetalhe(page);
      const item = { jobId, titulo: d.titulo, empresa: d.empresa, local: d.local, url, busca: 'url manual' };

      const bloq = bloqueadoPorTitulo(d.titulo);
      if (bloq) {
        log.dim(`   ✗ ${d.titulo} — título bloqueado (${bloq})`);
        paraFila.push({ ...item, score: 0, status: STATUS.PULADA, detalhe: 'título bloqueado (' + bloq + ')' });
        continue;
      }
      if (!d.temEasyApply) {
        log.aviso(`   ✗ ${d.titulo} — sem candidatura simplificada (use o modo manual)`);
        paraFila.push({ ...item, score: 0, status: STATUS.SEM_EASY_APLY, detalhe: 'sem Easy Apply' });
        continue;
      }

      const r = pontuar(perfil, { titulo: d.titulo, empresa: d.empresa, local: d.local, texto: d.texto });
      const completo = {
        ...item,
        score: r.score,
        prioridade: r.prioridade,
        batem: r.batem.map((x) => x.skill),
        faltam: r.faltam,
        notas: r.notas,
      };

      if (r.score < env.scoreMinimo) {
        log.aviso(`   ✗ ${d.titulo} @ ${d.empresa} — score ${r.score} < ${env.scoreMinimo}`);
        log.dim(`      ${r.notas.join(' | ')}`);
        paraFila.push({ ...completo, status: STATUS.PULADA, detalhe: `score ${r.score} abaixo do mínimo` });
      } else {
        log.ok(`   ✓ ${d.titulo} @ ${d.empresa} — score ${r.score}`);
        paraFila.push({ ...completo, status: STATUS.PENDENTE });
      }

      await dormir(1500 + Math.random() * 2500);
    } catch (e) {
      if (e.name === 'PrecisaDeVoce') throw e;
      log.erro(`   ! erro em ${url}: ${e.message.split('\n')[0]}`);
    }
  }

  const n = enfileirar(paraFila);
  log.ok(`${n} adicionada(s) à fila (${paraFila.filter((p) => p.status === STATUS.PENDENTE).length} pendente(s))`);
  return n;
}

export async function descobrir(page) {
  log.titulo('Descobrindo vagas');

  const paraFila = [];
  const idsVistos = new Set();
  const assinaturasVistas = new Set();

  for (const b of busca.buscas || []) {
    for (let pag = 0; pag < (busca.paginasPorBusca || 1); pag++) {
      const url = montarURL(b, pag);
      log.info(`busca "${b.nome}" — página ${pag + 1}`);

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (!(await esperarHidratacao(page))) {
        log.aviso('   a página não hidratou a tempo — pulando');
        await screenshot(page, 'sem-hidratacao');
        continue;
      }
      await verificarBloqueio(page);

      await rolarLista(page);
      const cards = await marcarCards(page);
      log.dim(`   ${cards.length} vagas na página`);
      if (!cards.length) {
        await screenshot(page, 'sem-cards');
        break;
      }

      for (const c of cards) {
        const assinatura = norm(c.titulo + '|' + c.empresa);
        if (assinaturasVistas.has(assinatura)) continue;
        assinaturasVistas.add(assinatura);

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

        try {
          const d = await abrirCard(page, c.idx);
          // Pausa aqui, e não no fim do laço: os caminhos que descartam a vaga
          // usam `continue` e pulavam a pausa, o que acelerava a varredura a
          // ponto da lista virtualizada não acompanhar os cliques seguintes.
          await dormir(1200 + Math.random() * 2000);

          const { jobId, texto, temEasyApply } = d;
          if (!jobId || idsVistos.has(jobId)) continue;
          idsVistos.add(jobId);

          // o painel de detalhe é a fonte confiável; o card é só um palpite
          const titulo = d.titulo || c.titulo;
          const empresa = d.empresa || c.empresa;
          const local = d.local || c.local;

          // rechecagem com o título de verdade
          const bloqReal = bloqueadoPorTitulo(titulo);
          if (bloqReal) {
            log.dim(`   ✗ "${titulo}" — título bloqueado (${bloqReal})`);
            continue;
          }

          const item = {
            jobId,
            titulo,
            empresa,
            local,
            url: 'https://www.linkedin.com/jobs/view/' + jobId + '/',
            busca: b.nome,
          };

          if (!temEasyApply) {
            log.dim(`   ✗ ${titulo} — sem candidatura simplificada`);
            paraFila.push({ ...item, score: 0, status: STATUS.SEM_EASY_APLY, detalhe: 'sem Easy Apply' });
            continue;
          }

          if (busca.descartarVagaEmIngles && pareceIngles(texto)) {
            log.dim(`   ✗ ${titulo} @ ${empresa} — descrição em inglês`);
            paraFila.push({ ...item, score: 0, status: STATUS.PULADA, detalhe: 'descrição em inglês' });
            continue;
          }

          const r = pontuar(perfil, { titulo, empresa, local, texto });
          const completo = {
            ...item,
            score: r.score,
            prioridade: r.prioridade,
            batem: r.batem.map((x) => x.skill),
            faltam: r.faltam,
            notas: r.notas,
          };

          if (r.score < env.scoreMinimo) {
            log.dim(`   ✗ ${titulo} @ ${empresa} — score ${r.score} < ${env.scoreMinimo}`);
            paraFila.push({ ...completo, status: STATUS.PULADA, detalhe: `score ${r.score} abaixo do mínimo` });
          } else {
            log.ok(`   ✓ ${titulo} @ ${empresa} — score ${r.score}`);
            paraFila.push({ ...completo, status: STATUS.PENDENTE });
          }
        } catch (e) {
          if (e.name === 'PrecisaDeVoce') throw e;
          log.aviso(`   ! erro em "${c.titulo}": ${e.message.split('\n')[0]}`);
        }
      }

      await dormir(3000 + Math.random() * 4000);
    }
  }

  const n = enfileirar(paraFila);
  const pendentes = paraFila.filter((p) => p.status === STATUS.PENDENTE).length;
  log.ok(`${n} vagas novas na fila (${pendentes} pendentes de candidatura)`);
  return n;
}
