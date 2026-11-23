import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { respostas, DIR_CONFIG, pausaCurta } from './config.mjs';
import { log, registrarPerguntaDesconhecida } from './log.mjs';
import { norm } from './avaliar.mjs';

/** Pergunta de triagem sem resposta conhecida. Aborta a vaga — nunca adivinha. */
export class PerguntaDesconhecida extends Error {
  constructor(rotulo, tipo, opcoes = []) {
    super(`pergunta sem resposta em respostas.json: "${rotulo}"`);
    this.name = 'PerguntaDesconhecida';
    this.rotulo = rotulo;
    this.tipo = tipo;
    this.opcoes = opcoes;
  }
}

/** Primeira regra cujo 'quando' casa com o rótulo. */
export function buscarResposta(rotulo) {
  const r = norm(rotulo);
  for (const regra of respostas.regras || []) {
    if (!regra.quando) continue;
    const achado = { achou: true, valor: regra.valor, valorSimNao: regra.valorSimNao, regra: regra.quando };
    try {
      if (new RegExp(norm(regra.quando), 'i').test(r)) return achado;
    } catch {
      if (r.includes(norm(regra.quando))) return achado;
    }
  }
  return { achou: false };
}

/**
 * Marca os campos do modal com data-bot-field e devolve um descritor de cada um.
 * Marcar é mais confiável que reencontrar por seletor depois.
 */
async function mapearCampos(modal) {
  return await modal.evaluate((raiz) => {
    const descritores = [];
    let idx = 0;

    const rotuloDe = (el) => {
      // 1. <label for="id">
      if (el.id) {
        const l = raiz.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l?.innerText?.trim()) return l.innerText.trim();
      }
      // 2. aria-label / aria-labelledby
      const aria = el.getAttribute('aria-label');
      if (aria?.trim()) return aria.trim();
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const txt = by
          .split(/\s+/)
          .map((id) => raiz.querySelector(`#${CSS.escape(id)}`)?.innerText?.trim() || '')
          .filter(Boolean)
          .join(' ');
        if (txt) return txt;
      }
      // 3. <legend> do fieldset
      const fs = el.closest('fieldset');
      const lg = fs?.querySelector('legend');
      if (lg?.innerText?.trim()) return lg.innerText.trim();
      // 4. label ancestral, ou o texto do grupo
      const lab = el.closest('label');
      if (lab?.innerText?.trim()) return lab.innerText.trim();
      const grupo = el.closest('[class*="form-element"], [class*="grouping"], div');
      return grupo?.innerText?.trim()?.split('\n')[0] || '';
    };

    const visivel = (el) => {
      const s = getComputedStyle(el);
      return s.display !== 'none' && s.visibility !== 'hidden' && el.offsetParent !== null;
    };

    /**
     * Rótulos das opções de um grupo de radio ("Yes"/"No").
     *
     * Na UI nova o input é invisível e estilizado: value é null, aria-label é
     * null e o <label for> existe mas está VAZIO (é só a bolinha desenhada).
     * O texto fica num ancestral — mas qual? Subir um número fixo de níveis
     * erra: perto demais devolve vazio, longe demais devolve a pergunta
     * inteira repetida em todas as opções.
     *
     * A regra confiável é comparativa: o rótulo é o texto que DIFERE entre as
     * alternativas do mesmo grupo. Se os textos são iguais, não são rótulos de
     * opção — são o container da pergunta. Então subimos nível a nível até os
     * textos ficarem distintos entre si.
     */
    const rotulosDoGrupo = (els) => {
      const limpar = (t) => String(t || '').trim().split('\n')[0].trim();

      const diretos = els.map((e) => {
        for (const c of [
          e.id ? raiz.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText : null,
          e.closest('label')?.innerText,
          e.getAttribute('aria-label'),
        ]) {
          const t = limpar(c);
          if (t && t.toLowerCase() !== 'on' && t.length <= 60) return t;
        }
        return null;
      });
      if (diretos.every(Boolean) && new Set(diretos).size === els.length) return diretos;

      for (let nivel = 1; nivel <= 5; nivel++) {
        const textos = els.map((e) => {
          let el = e;
          for (let i = 0; i < nivel && el; i++) el = el.parentElement;
          return limpar(el?.innerText || el?.textContent);
        });
        if (textos.every((t) => t && t.length <= 60) && new Set(textos).size === els.length) {
          return textos;
        }
      }

      return els.map((e, i) => limpar(e.getAttribute('value')) || `opção ${i + 1}`);
    };

    // Percorre os campos na ORDEM DO DOM, como um humano preencheria.
    // Antes isto era agrupado por tipo (todos os radios, depois os selects,
    // depois os textos): se um radio abortasse a vaga, os campos de texto que
    // vinham ANTES dele no formulário nunca chegavam a ser preenchidos.
    const radiosVistos = new Set();

    for (const el of raiz.querySelectorAll('input, select, textarea')) {
      const tag = el.tagName.toLowerCase();
      const tipoInput = (el.getAttribute('type') || '').toLowerCase();

      // radio: um descritor por grupo, na posição do primeiro do grupo
      if (tag === 'input' && tipoInput === 'radio') {
        const nome = el.name || rotuloDe(el);
        if (radiosVistos.has(nome)) continue;
        radiosVistos.add(nome);

        const els = nome && el.name
          ? [...raiz.querySelectorAll(`input[type="radio"][name="${CSS.escape(nome)}"]`)]
          : [el];
        const marca = String(idx++);
        els.forEach((e, i) => e.setAttribute('data-bot-field', marca + ':' + i));
        descritores.push({
          marca,
          tipo: 'radio',
          rotulo: rotuloDe(els[0]),
          opcoes: rotulosDoGrupo(els),
          obrigatorio:
            els.some((e) => e.required || e.getAttribute('aria-required') === 'true') ||
            !!els[0].closest('fieldset') ||
            /\*/.test(rotuloDe(els[0])),
          jaRespondido: els.some((e) => e.checked),
          nome,
        });
        continue;
      }

      if (!visivel(el)) continue;

      if (tag === 'select') {
        const marca = String(idx++);
        el.setAttribute('data-bot-field', marca);
        descritores.push({
          marca,
          tipo: 'select',
          rotulo: rotuloDe(el),
          opcoes: [...el.options].map((o) => o.textContent.trim()).filter(Boolean),
          obrigatorio: el.required || el.getAttribute('aria-required') === 'true',
          jaRespondido:
            !!el.value && !/^(selecion|select|choose|--)/i.test(el.options[el.selectedIndex]?.text || ''),
        });
        continue;
      }

      if (tag === 'input' && tipoInput === 'checkbox') {
        const marca = String(idx++);
        el.setAttribute('data-bot-field', marca);
        descritores.push({
          marca,
          tipo: 'checkbox',
          rotulo: rotuloDe(el),
          obrigatorio: el.required || el.getAttribute('aria-required') === 'true',
          jaRespondido: el.checked,
          id: el.id,
        });
        continue;
      }

      if (tag === 'textarea' || ['text', 'number', 'tel', 'email', ''].includes(tipoInput)) {
        const marca = String(idx++);
        el.setAttribute('data-bot-field', marca);
        descritores.push({
          marca,
          tipo: tag === 'textarea' ? 'textarea' : tipoInput === 'number' ? 'number' : 'texto',
          rotulo: rotuloDe(el),
          obrigatorio: el.required || el.getAttribute('aria-required') === 'true' || /\*/.test(rotuloDe(el)),
          jaRespondido: !!el.value?.trim(),
          valorAtual: el.value?.trim() || '',
        });
      }
    }

    return descritores;
  });
}

/** Opção do select/radio que mais se parece com o valor desejado. */
export function casarOpcao(opcoes, valor) {
  const v = norm(valor);
  let achada = opcoes.find((o) => norm(o) === v);
  if (achada) return achada;
  achada = opcoes.find((o) => norm(o).includes(v) || v.includes(norm(o)));
  if (achada) return achada;
  // Sim/Não em inglês e vice-versa
  const sinonimos = { sim: ['yes'], nao: ['no'], yes: ['sim'], no: ['nao'] };
  for (const alt of sinonimos[v] || []) {
    achada = opcoes.find((o) => norm(o) === alt || norm(o).startsWith(alt));
    if (achada) return achada;
  }
  return null;
}

/**
 * Preenche um passo do modal.
 * @returns {Promise<Array>} campos respondidos
 * @throws {PerguntaDesconhecida} se um campo obrigatório não tem resposta conhecida
 */
export async function preencherPasso(modal, page, contextoVaga) {
  const campos = await mapearCampos(modal);
  const respondidos = [];

  for (const c of campos) {
    const rotulo = (c.rotulo || '').replace(/\s+/g, ' ').trim();

    // "seguir a empresa" — decisão sua, não é pergunta de triagem.
    // O rótulo real é "Siga a empresa X para ficar por dentro...", não
    // "seguir": sem o "siga" aqui, o checkbox ficava marcado por padrão e
    // você passava a seguir toda empresa onde se candidatasse.
    if (/seguir|siga|follow/i.test(rotulo) && c.tipo === 'checkbox') {
      const alvo = respostas.seguirEmpresa === true;
      if (c.jaRespondido !== alvo) {
        const loc = modal.locator(`[data-bot-field="${c.marca}"]`).first();
        await loc.setChecked(alvo, { force: true }).catch(() => {});
        log.dim(`      seguir empresa: ${alvo ? 'sim' : 'não'}`);
      }
      continue;
    }

    // LinkedIn já preencheu com os dados do seu perfil: não mexe
    if (c.jaRespondido) {
      log.dim(`      · "${rotulo.slice(0, 55)}" → já preenchido`);
      continue;
    }

    const resp = buscarResposta(rotulo);
    const { achou } = resp;
    // "tem experiência com X?" (Sim/Não) e "quantos anos de X?" (número) são a
    // mesma regra com respostas diferentes — valorSimNao cobre o caso de escolha.
    const ehEscolha = c.tipo === 'radio' || c.tipo === 'select';
    const valor = ehEscolha && resp.valorSimNao !== undefined ? resp.valorSimNao : resp.valor;

    if (!achou || valor === null || valor === undefined || valor === '') {
      if (c.obrigatorio) {
        registrarPerguntaDesconhecida(rotulo, c.tipo, contextoVaga, c.opcoes || []);
        throw new PerguntaDesconhecida(rotulo, c.tipo, c.opcoes || []);
      }
      log.dim(`      · "${rotulo.slice(0, 55)}" → sem resposta, campo opcional, deixando vazio`);
      continue;
    }

    try {
      if (c.tipo === 'radio') {
        const opcao = casarOpcao(c.opcoes, String(valor));
        if (!opcao) {
          registrarPerguntaDesconhecida(rotulo, 'radio', contextoVaga, c.opcoes);
          throw new PerguntaDesconhecida(rotulo, 'radio (nenhuma opção casou com "' + valor + '")', c.opcoes);
        }
        const i = c.opcoes.indexOf(opcao);
        const alvo = modal.locator(`[data-bot-field="${c.marca}:${i}"]`).first();
        await alvo.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
        try {
          await alvo.check({ force: true, timeout: 5000 });
        } catch {
          // o input do radio é invisível (a bolinha é desenhada por CSS), então
          // o Playwright não acha ponto clicável. O clique via JS dispara os
          // mesmos eventos que o React escuta, sem depender de viewport.
          await alvo.evaluate((el) => el.click());
        }
      } else if (c.tipo === 'select') {
        const opcao = casarOpcao(c.opcoes, String(valor));
        if (!opcao) {
          registrarPerguntaDesconhecida(rotulo, 'select', contextoVaga, c.opcoes);
          throw new PerguntaDesconhecida(rotulo, 'select (nenhuma opção casou com "' + valor + '")', c.opcoes);
        }
        await modal.locator(`[data-bot-field="${c.marca}"]`).first().selectOption({ label: opcao });
      } else if (c.tipo === 'checkbox') {
        const marcar = valor === true || norm(valor) === 'sim' || norm(valor) === 'true';
        const alvo = modal.locator(`[data-bot-field="${c.marca}"]`).first();
        await alvo.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
        try {
          await alvo.setChecked(marcar, { force: true, timeout: 5000 });
        } catch {
          await alvo.evaluate((el, q) => {
            if (el.checked !== q) el.click();
          }, marcar);
        }
      } else {
        const loc = modal.locator(`[data-bot-field="${c.marca}"]`).first();
        await loc.click({ timeout: 5000 }).catch(() => {});
        await loc.fill(String(valor));
        await pausaCurta(200, 600);
        // campos de autocomplete (cidade, por ex.) abrem dropdown: escolhe a 1a sugestão
        const sugestao = page.locator('.basic-typeahead__selectable, [role="option"]').first();
        if (await sugestao.count().catch(() => 0)) {
          await sugestao.click({ timeout: 2000 }).catch(() => {});
        }
      }

      respondidos.push({ rotulo, tipo: c.tipo, valor: String(valor).slice(0, 60) });
      log.dim(`      ✎ "${rotulo.slice(0, 55)}" → "${String(valor).slice(0, 40)}"`);
      await pausaCurta(300, 900);
    } catch (e) {
      if (e.name === 'PerguntaDesconhecida') throw e;
      log.aviso(`      ! não consegui preencher "${rotulo.slice(0, 40)}": ${e.message}`);
      if (c.obrigatorio) throw new PerguntaDesconhecida(rotulo, c.tipo + ' (falha ao preencher)', c.opcoes || []);
    }
  }

  // upload de CV, se a etapa pedir e você configurou um arquivo
  if (respostas.arquivoCV) {
    const input = modal.locator('input[type="file"]').first();
    if (await input.count().catch(() => 0)) {
      const caminho = join(DIR_CONFIG, respostas.arquivoCV);
      if (existsSync(caminho)) {
        await input.setInputFiles(caminho).catch((e) => log.aviso('      ! upload do CV falhou: ' + e.message));
        log.dim('      ✎ CV anexado: ' + respostas.arquivoCV);
      } else {
        log.aviso('      ! config/' + respostas.arquivoCV + ' não existe — usando o CV salvo no LinkedIn');
      }
    }
  }

  return respondidos;
}

/** Mensagens de erro de validação que o LinkedIn mostra no passo atual. */
export async function errosDoPasso(modal) {
  return await modal
    .evaluate((raiz) =>
      [
        ...raiz.querySelectorAll(
          '.artdeco-inline-feedback--error, [class*="form-element__error"], .fb-dash-form-element__error-text'
        ),
      ]
        .map((e) => e.innerText.trim())
        .filter(Boolean)
    )
    .catch(() => []);
}
