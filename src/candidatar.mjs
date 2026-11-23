import { ENVIA_DE_VERDADE, pausaCurta, dormir } from './config.mjs';
import { log, screenshot, registrarCSV } from './log.mjs';
import { verificarBloqueio, primeiroQueExistir, esperarHidratacao, PrecisaDeVoce } from './browser.mjs';
import { preencherPasso, errosDoPasso, PerguntaDesconhecida } from './formulario.mjs';
import { STATUS } from './fila.mjs';

// O LinkedIn passou a usar classes CSS com nome gerado (cfsj5c, cfskdg...), que
// mudam a cada deploy deles. O que sobrou de estável é data-view-name, os
// atributos ARIA e o texto. Nessa ordem.
// Atenção: [attr*="..."] é case-sensitive; o aria-label real é
// "Usar a candidatura simplificada para esta vaga" (minúsculo). Por isso
// :has-text(), que ignora caixa, vem junto.
const SEL_BOTAO_APLICAR = [
  'button[data-view-name="job-apply-button"]',
  '[data-view-name="job-apply-button"]',
  'button[aria-label*="candidatura simplificada" i]',
  'button[aria-label*="easy apply" i]',
  'button:has-text("Candidatura simplificada")',
  'button:has-text("Easy Apply")',
  'button.jobs-apply-button',
];
const SEL_MODAL = [
  'div.jobs-easy-apply-modal',
  'div[data-test-modal][role="dialog"]',
  'div[aria-labelledby="jobs-apply-header"]',
  'div[role="dialog"]',
];
const SEL_ENVIAR = [
  'button[aria-label*="Enviar candidatura"]',
  'button[aria-label*="Submit application"]',
  'button:has-text("Enviar candidatura")',
  'button:has-text("Submit application")',
];
const SEL_REVISAR = [
  'button[aria-label*="Revisar"]',
  'button[aria-label*="Review"]',
  'button:has-text("Revisar")',
  'button:has-text("Review")',
];
const SEL_AVANCAR = [
  'button[data-easy-apply-next-button]',
  'button[aria-label*="Avançar"]',
  'button[aria-label*="Continue to next step"]',
  'button:has-text("Avançar")',
  'button:has-text("Próxima")',
  'button:has-text("Next")',
];
const SEL_FECHAR = ['button[aria-label*="Dispensar"]', 'button[aria-label*="Dismiss"]', 'button.artdeco-modal__dismiss'];
const SEL_DESCARTAR = [
  'button[data-control-name="discard_application_confirm_btn"]',
  'button:has-text("Descartar")',
  'button:has-text("Discard")',
];

/** Fecha o modal sem enviar. Usado no dry-run e quando aborta. */
async function desistir(page, motivo) {
  log.dim('      fechando o modal sem enviar (' + motivo + ')');
  const fechar = await primeiroQueExistir(page, SEL_FECHAR, 4000);
  if (fechar) {
    await fechar.click({ timeout: 4000 }).catch(() => {});
    await pausaCurta(600, 1200);
    const descartar = await primeiroQueExistir(page, SEL_DESCARTAR, 3000);
    if (descartar) await descartar.click({ timeout: 4000 }).catch(() => {});
  }
  await pausaCurta(500, 1000);
  // garante que não sobrou modal aberto
  await page.keyboard.press('Escape').catch(() => {});
}

/** Impressão digital do passo atual, pra saber se o "Avançar" realmente avançou. */
async function digital(modal) {
  try {
    const t = await modal.innerText({ timeout: 4000 });
    return t.replace(/\s+/g, ' ').slice(0, 400);
  } catch {
    return '';
  }
}

/**
 * Candidata-se a uma vaga.
 * @returns {{status:string, detalhe:string, perguntas:number}}
 */
export async function candidatar(page, item) {
  const rotuloVaga = `${item.titulo} @ ${item.empresa || '?'}`;
  log.titulo(`${ENVIA_DE_VERDADE ? 'CANDIDATANDO' : 'SIMULANDO'} — ${rotuloVaga} (score ${item.score})`);

  const registro = {
    job_id: item.jobId,
    empresa: item.empresa || '',
    vaga: item.titulo || '',
    local: item.local || '',
    score: item.score ?? '',
    url: item.url || '',
    perguntas_respondidas: 0,
    resultado: '',
    detalhe: '',
  };

  const finalizar = (status, detalhe, perguntas = 0) => {
    registro.resultado = status;
    registro.detalhe = detalhe;
    registro.perguntas_respondidas = perguntas;
    registrarCSV(registro);
    return { status, detalhe, perguntas };
  };

  await page.goto(item.url, { waitUntil: 'domcontentloaded' });
  // a página responde em ~1s mas o botão de candidatura só aparece lá pelos 7s
  await esperarHidratacao(page);
  await verificarBloqueio(page);

  // já candidatado? o LinkedIn mostra "Candidatura enviada"
  const corpo = await page.locator('body').innerText().catch(() => '');
  if (/candidatura enviada|applied \d|já se candidatou|you've applied/i.test(corpo)) {
    log.info('   já candidatado anteriormente — pulando');
    return finalizar(STATUS.APLICADA, 'já estava candidatado');
  }

  const botao = await primeiroQueExistir(page, SEL_BOTAO_APLICAR, 6000);
  if (!botao) {
    log.aviso('   sem botão de candidatura simplificada');
    return finalizar(STATUS.SEM_EASY_APLY, 'botão de Easy Apply não encontrado');
  }

  await botao.click({ timeout: 8000 });
  await pausaCurta(1200, 2500);

  const modal = await primeiroQueExistir(page, SEL_MODAL, 10_000);
  if (!modal) {
    await screenshot(page, 'modal-nao-abriu-' + item.jobId);
    return finalizar(STATUS.ERRO, 'o modal de candidatura não abriu');
  }

  let totalPerguntas = 0;

  try {
    for (let passo = 1; passo <= 12; passo++) {
      await verificarBloqueio(page);
      log.info(`   passo ${passo}`);

      const antes = await digital(modal);
      const respondidos = await preencherPasso(modal, page, rotuloVaga);
      totalPerguntas += respondidos.length;

      // 1) é o último passo? (tem botão de enviar)
      const enviar = await primeiroQueExistir(page, SEL_ENVIAR, 2500);
      if (enviar) {
        if (!ENVIA_DE_VERDADE) {
          log.ok('   [dry-run] formulário completo — NÃO vou enviar. Rode com MODO=real pra valer.');
          await screenshot(page, 'dry-run-' + item.jobId);
          await desistir(page, 'dry-run');
          return finalizar(STATUS.SIMULADA, 'dry-run: chegou até o envio', totalPerguntas);
        }
        await enviar.click({ timeout: 8000 });
        await pausaCurta(2500, 4500);

        const depois = await page.locator('body').innerText().catch(() => '');
        if (/candidatura enviada|application sent|candidatura foi enviada|your application was sent/i.test(depois)) {
          log.ok('   ✓ CANDIDATURA ENVIADA');
        } else {
          log.aviso('   enviei o formulário mas não achei a confirmação — confira em "Minhas vagas"');
        }
        // fecha o modal de "candidatura enviada" / sugestões
        const fechar = await primeiroQueExistir(page, SEL_FECHAR, 4000);
        if (fechar) await fechar.click({ timeout: 4000 }).catch(() => {});
        return finalizar(STATUS.APLICADA, 'enviada', totalPerguntas);
      }

      // 2) revisar, senão avançar
      const proximo =
        (await primeiroQueExistir(page, SEL_REVISAR, 1500)) ||
        (await primeiroQueExistir(page, SEL_AVANCAR, 2500));

      if (!proximo) {
        await screenshot(page, 'sem-botao-' + item.jobId);
        await desistir(page, 'não achei botão de avançar/enviar');
        return finalizar(STATUS.ERRO, 'nenhum botão de avançar/enviar no passo ' + passo, totalPerguntas);
      }

      await proximo.click({ timeout: 8000 });
      await pausaCurta(1400, 2800);

      // 3) o passo avançou mesmo?
      const erros = await errosDoPasso(modal);
      const depois = await digital(modal);
      if (erros.length) {
        log.aviso('   validação barrou: ' + erros.join(' | '));
        await screenshot(page, 'validacao-' + item.jobId);
        await desistir(page, 'erro de validação');
        return finalizar(
          STATUS.REVISAO,
          'validação do LinkedIn: ' + erros.join(' | ').slice(0, 200),
          totalPerguntas
        );
      }
      if (depois === antes) {
        log.aviso('   o formulário não avançou — provavelmente um campo obrigatório que não sei responder');
        await screenshot(page, 'travado-' + item.jobId);
        await desistir(page, 'formulário travado');
        return finalizar(STATUS.REVISAO, 'formulário não avançou no passo ' + passo, totalPerguntas);
      }
    }

    await desistir(page, 'passos demais');
    return finalizar(STATUS.ERRO, 'mais de 12 passos — formulário fora do padrão', totalPerguntas);
  } catch (e) {
    if (e instanceof PrecisaDeVoce) throw e;

    if (e instanceof PerguntaDesconhecida) {
      log.aviso(`   ⚠ pergunta sem resposta: "${e.rotulo}"`);
      log.aviso('     → anotada em data/perguntas-sem-resposta.txt. Adicione em config/respostas.json.');
      await screenshot(page, 'pergunta-' + item.jobId);
      await desistir(page, 'pergunta desconhecida');
      return finalizar(STATUS.REVISAO, 'pergunta sem resposta: ' + e.rotulo.slice(0, 150), totalPerguntas);
    }

    log.erro('   erro inesperado: ' + e.message);
    await screenshot(page, 'erro-' + item.jobId);
    await desistir(page, 'erro').catch(() => {});
    return finalizar(STATUS.ERRO, e.message.slice(0, 200), totalPerguntas);
  }
}
