import {
  env,
  ENVIA_DE_VERDADE,
  intervaloComJitter,
  dentroDaJanela,
  msAteJanelaAbrir,
  dormir,
  perfil,
} from './config.mjs';
import { log, lerContador, incrementarContador } from './log.mjs';
import { abrirNavegador, estaLogado, verificarBloqueio, PrecisaDeVoce } from './browser.mjs';
import { descobrir, adicionarPorUrl } from './descobrir.mjs';
import { candidatar } from './candidatar.mjs';
import { login } from './login.mjs';
import { proximaPendente, atualizarItem, resumo, imprimirFila, STATUS } from './fila.mjs';

const fmtMin = (ms) => (ms / 60000).toFixed(1);

let encerrando = false;
process.on('SIGTERM', () => {
  log.aviso('SIGTERM — encerrando depois da vaga atual');
  encerrando = true;
});
process.on('SIGINT', () => {
  log.aviso('Ctrl+C — encerrando depois da vaga atual (de novo pra forçar)');
  if (encerrando) process.exit(130);
  encerrando = true;
});

function banner() {
  console.log('');
  console.log('  LinkedIn auto-apply — ' + perfil.nome);
  console.log('  ' + '─'.repeat(66));
  console.log(
    '  modo: ' +
      (ENVIA_DE_VERDADE ? '\x1b[31mREAL (envia candidaturas de verdade)\x1b[0m' : '\x1b[32mDRY (não envia nada)\x1b[0m')
  );
  console.log(
    `  ritmo: ~${env.intervaloMinutos} min ±${Math.round(env.jitter * 100)}%  ·  ` +
      `máx ${env.maxPorSessao}/execução, ${env.maxPorDia}/dia  ·  score mín ${env.scoreMinimo}`
  );
  if (env.janelaHorario) console.log('  janela: ' + env.janelaHorario + ' (' + (process.env.TZ || 'UTC') + ')');
  console.log('  ' + '─'.repeat(66));
  console.log('');
}

/**
 * Bloqueio do LinkedIn: para e espera VOCÊ resolver pelo VNC.
 * Nunca tenta resolver CAPTCHA nem contornar verificação.
 */
async function aguardarVoce(page, erro) {
  const porta = process.env.PORTA_VNC || 7900;
  console.log('');
  log.erro('═'.repeat(70));
  log.erro('O LINKEDIN PRECISA DE VOCÊ');
  log.erro(erro.message);
  log.erro('');
  log.erro(`Abra http://localhost:${porta} e resolva na tela. Eu volto sozinho quando passar.`);
  log.erro('Se a conta foi restringida: pare o bot (docker compose down) e não reinicie.');
  log.erro('═'.repeat(70));
  console.log('');

  for (let i = 0; i < 60; i++) {
    await dormir(60_000);
    if (encerrando) return false;
    try {
      await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
      await verificarBloqueio(page);
      log.ok('✓ resolvido, retomando');
      return true;
    } catch {
      log.dim(`   ... ainda bloqueado (${i + 1} min)`);
    }
  }
  log.erro('1 hora sem resolver. Encerrando.');
  return false;
}

async function loop(page) {
  let enviadasNaSessao = 0;

  while (!encerrando) {
    // janela de horário
    if (!dentroDaJanela()) {
      const espera = msAteJanelaAbrir();
      log.info(`fora da janela ${env.janelaHorario} — dormindo ${fmtMin(espera)} min`);
      await dormir(Math.min(espera, 30 * 60_000));
      continue;
    }

    // teto diário
    const contador = lerContador();
    if (contador.enviadas >= env.maxPorDia) {
      log.aviso(`teto diário atingido (${contador.enviadas}/${env.maxPorDia}). Até amanhã.`);
      break;
    }
    if (enviadasNaSessao >= env.maxPorSessao) {
      log.aviso(`teto da execução atingido (${env.maxPorSessao}). Encerrando.`);
      break;
    }

    // próxima da fila; se vazia, sai pra procurar mais
    let item = proximaPendente();
    if (!item) {
      log.info('fila sem pendentes — procurando vagas novas');
      try {
        await descobrir(page);
      } catch (e) {
        if (e instanceof PrecisaDeVoce) {
          if (!(await aguardarVoce(page, e))) break;
          continue;
        }
        throw e;
      }
      item = proximaPendente();
      if (!item) {
        log.info('nada novo. Dormindo 30 min antes de procurar de novo.');
        await dormir(30 * 60_000);
        continue;
      }
    }

    // candidatura
    let resultado;
    try {
      resultado = await candidatar(page, item);
    } catch (e) {
      if (e instanceof PrecisaDeVoce) {
        if (!(await aguardarVoce(page, e))) break;
        continue; // tenta a mesma vaga de novo
      }
      log.erro('falha grave: ' + e.message);
      resultado = { status: STATUS.ERRO, detalhe: e.message.slice(0, 200), perguntas: 0 };
    }

    atualizarItem(item.jobId, {
      status: resultado.status,
      detalhe: resultado.detalhe,
      tentativas: (item.tentativas || 0) + 1,
      processadaEm: new Date().toISOString(),
    });

    if (resultado.status === STATUS.APLICADA) {
      enviadasNaSessao++;
      const c = incrementarContador();
      log.ok(`   total: ${enviadasNaSessao} nesta execução, ${c.enviadas}/${env.maxPorDia} hoje`);
    }

    const r = resumo();
    log.dim('   fila: ' + Object.entries(r.por).map(([k, v]) => `${k}=${v}`).join(' '));

    if (encerrando) break;
    if (!proximaPendente() && enviadasNaSessao >= env.maxPorSessao) break;

    // pausa longa periódica
    if (env.pausaLongaACada > 0 && enviadasNaSessao > 0 && enviadasNaSessao % env.pausaLongaACada === 0) {
      log.info(`pausa longa de ${env.pausaLongaMinutos} min (a cada ${env.pausaLongaACada} candidaturas)`);
      await dormir(env.pausaLongaMinutos * 60_000);
    }

    const espera = intervaloComJitter();
    log.info(`aguardando ${fmtMin(espera)} min até a próxima`);
    await dormir(espera);
  }

  const r = resumo();
  console.log('');
  log.ok(`Fim. ${enviadasNaSessao} candidatura(s) nesta execução.`);
  log.info('fila: ' + Object.entries(r.por).map(([k, v]) => `${k}=${v}`).join('  '));
  log.info('detalhes em data/candidaturas.csv');
  if (r.por[STATUS.REVISAO]) {
    log.aviso(
      `${r.por[STATUS.REVISAO]} vaga(s) em revisão manual — veja data/perguntas-sem-resposta.txt ` +
        'e complete config/respostas.json'
    );
  }
}

function ajuda() {
  console.log(`
LinkedIn auto-apply

  docker compose run --rm --service-ports bot login       login manual (uma vez)
  docker compose run --rm bot descobrir                   só varre e enfileira
  docker compose run --rm bot fila                        mostra a fila
  docker compose run --rm bot aplicar                     candidata-se a UMA vaga
  docker compose run --rm bot adicionar <url> [url...]    põe vagas na fila pelo link (alertas por e-mail)
  docker compose run --rm bot teste                       roda os testes
  node src/painel.mjs  (ou: bot painel)                   gera data/painel.html pra ver no navegador
  docker compose up                                       loop completo (descobre + candidata)

Modo: MODO=dry no .env não envia nada. MODO=real envia de verdade.
`);
}

// ─────────────────────────── main ───────────────────────────

const comando = process.argv[2] || 'loop';

// comandos que não precisam de browser
if (comando === 'fila') {
  imprimirFila();
  process.exit(0);
}
if (comando === 'teste' || comando === 'test') {
  await import('./teste.mjs');
  process.exit(process.exitCode || 0);
}
if (comando === 'painel') {
  const { gerarPainel } = await import('./painel.mjs');
  const r = gerarPainel();
  log.ok(`painel gerado: data/painel.html`);
  log.info(`${r.enviadas} enviadas · ${r.simuladas} simuladas · ${r.fila} vagas na fila`);
  log.info('abra o arquivo no navegador (ele não precisa de internet)');
  process.exit(0);
}
if (comando === 'ajuda' || comando === '--help' || comando === '-h') {
  ajuda();
  process.exit(0);
}

banner();

const { ctx, page } = await abrirNavegador();

try {
  if (comando === 'login') {
    const ok = await login(page);
    process.exitCode = ok ? 0 : 1;
  } else {
    if (!(await estaLogado(page))) {
      log.erro('não está logado. Rode primeiro:');
      log.erro('  docker compose run --rm --service-ports bot login');
      process.exitCode = 1;
    } else if (comando === 'descobrir') {
      await descobrir(page);
      imprimirFila();
    } else if (comando === 'adicionar') {
      const urls = process.argv.slice(3).filter(Boolean);
      if (!urls.length) {
        log.erro('uso: adicionar <url da vaga> [outra url...]');
        log.info('aceita link /jobs/view/123, link com currentJobId=123, ou só o número');
        process.exitCode = 1;
      } else {
        await adicionarPorUrl(page, urls);
        imprimirFila();
      }
    } else if (comando === 'aplicar') {
      const item = proximaPendente();
      if (!item) {
        log.info('nenhuma vaga pendente. Rode "descobrir" primeiro.');
      } else {
        const r = await candidatar(page, item);
        atualizarItem(item.jobId, { status: r.status, detalhe: r.detalhe, processadaEm: new Date().toISOString() });
        if (r.status === STATUS.APLICADA) incrementarContador();
      }
    } else if (comando === 'loop') {
      await loop(page);
    } else {
      ajuda();
    }
  }
} catch (e) {
  if (e instanceof PrecisaDeVoce) {
    log.erro(e.message);
    process.exitCode = 2;
  } else {
    log.erro('erro fatal: ' + (e.stack || e.message));
    process.exitCode = 1;
  }
} finally {
  await ctx.close().catch(() => {});
}
