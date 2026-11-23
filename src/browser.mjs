import { DIR_PERFIL_CHROME, env, pausaCurta } from './config.mjs';
import { log, screenshot } from './log.mjs';

/**
 * Contexto persistente: os cookies ficam no volume, então o login é só uma vez.
 * Headed sob Xvfb por padrão — headless é bem mais fácil de detectar, e você
 * precisa poder assumir o controle pelo VNC quando o LinkedIn pedir verificação.
 */
export async function abrirNavegador() {
  // import dinâmico: assim os comandos que não usam browser ("fila", "ajuda")
  // rodam sem o Playwright instalado.
  const { chromium } = await import('playwright');

  const ctx = await chromium.launchPersistentContext(DIR_PERFIL_CHROME, {
    headless: env.headless,
    viewport: { width: 1440, height: 900 },
    locale: 'pt-BR',
    timezoneId: process.env.TZ || 'America/Fortaleza',
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--start-maximized',
    ],
    ignoreDefaultArgs: ['--enable-automation'],
  });

  // navigator.webdriver = true é o sinal mais óbvio de automação
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  ctx.setDefaultTimeout(20_000);
  const page = ctx.pages()[0] || (await ctx.newPage());
  return { ctx, page };
}

export class PrecisaDeVoce extends Error {
  constructor(motivo) {
    super(motivo);
    this.name = 'PrecisaDeVoce';
  }
}

/**
 * Checkpoint, CAPTCHA ou sessão expirada: o bot NÃO tenta resolver.
 * Para, tira screenshot e te chama pelo VNC.
 */
export async function verificarBloqueio(page) {
  const url = page.url();
  if (/\/checkpoint\/|\/uas\/login|\/authwall/.test(url)) {
    await screenshot(page, 'bloqueio');
    throw new PrecisaDeVoce(
      'LinkedIn pediu verificação ou a sessão caiu (' + url + ').\n' +
        '   Abra http://localhost:' + (process.env.PORTA_VNC || 7900) + ' e resolva na mão.'
    );
  }

  const texto = norm(await page.title()) + ' ' + norm(await textoDoCorpo(page));
  const sinais = [
    'atividade incomum',
    'unusual activity',
    'verifique que voce e humano',
    'verify you are human',
    'nao e um robo',
    'not a robot',
    'resolva o desafio',
    'security verification',
    'sua conta foi restringida',
    'account has been restricted',
    'temporariamente restrita',
  ];
  const achado = sinais.find((s) => texto.includes(s));
  if (achado) {
    await screenshot(page, 'captcha-ou-restricao');
    throw new PrecisaDeVoce(
      'Página de verificação/restrição detectada ("' + achado + '").\n' +
        '   O bot não resolve CAPTCHA. Abra http://localhost:' +
        (process.env.PORTA_VNC || 7900) +
        ' e resolva você.\n' +
        '   Se a conta foi restringida: pare, não reinicie o bot.'
    );
  }
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

async function textoDoCorpo(page) {
  try {
    return await page.locator('body').innerText({ timeout: 3000 });
  } catch {
    return '';
  }
}

/** Está logado? */
export async function estaLogado(page) {
  await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
  await pausaCurta(1500, 2500);
  const url = page.url();
  return !/\/uas\/login|\/login|\/authwall|\/checkpoint\//.test(url);
}

/**
 * Primeiro elemento VISÍVEL entre os seletores, na ordem dada.
 *
 * Importante: percorre todos os elementos que casam, não só o .first().
 * O LinkedIn mantém overlays escondidos que casam com seletores genéricos
 * (o widget de Mensagens é um role="dialog" e vem antes no DOM), então olhar
 * só o primeiro fazia o bot concluir que o modal de candidatura não existia.
 */
export async function primeiroQueExistir(scope, seletores, timeout = 8000) {
  const fim = Date.now() + timeout;
  while (Date.now() < fim) {
    for (const sel of seletores) {
      try {
        const todos = scope.locator(sel);
        const n = Math.min(await todos.count(), 8);
        for (let i = 0; i < n; i++) {
          const loc = todos.nth(i);
          if (await loc.isVisible().catch(() => false)) return loc;
        }
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/**
 * A UI nova do LinkedIn hidrata devagar: a página responde em ~1s mas os
 * elementos interativos (incluindo o botão de candidatura) só aparecem lá
 * pelos 6-8s. Esperar tempo fixo é o que fazia o bot achar que nenhuma vaga
 * tinha Candidatura Simplificada. Aqui a gente espera o sinal, não o relógio.
 */
export async function esperarHidratacao(page, timeout = 30_000) {
  const fim = Date.now() + timeout;
  while (Date.now() < fim) {
    const pronto = await page
      .evaluate(() => {
        // A página da vaga e o feed expõem data-view-name; a BUSCA não expõe
        // nenhum. Então o sinal é "qualquer um dos dois": gancho semântico OU
        // o texto que todo card de vaga carrega.
        if (document.querySelectorAll('[data-view-name]').length > 0) return true;
        const t = document.body?.innerText || '';
        return /Candidatura simplificada|Easy Apply|Sobre a vaga|resultados/i.test(t);
      })
      .catch(() => false);
    if (pronto) {
      await pausaCurta(1500, 2600); // deixa o resto da lista pintar
      return true;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Scroll gradual — carrega lazy-load e parece menos robótico que um jump. */
export async function rolarDevagar(page, passos = 6) {
  for (let i = 0; i < passos; i++) {
    await page.mouse.wheel(0, 300 + Math.random() * 400);
    await pausaCurta(250, 700);
  }
}

export { log };
