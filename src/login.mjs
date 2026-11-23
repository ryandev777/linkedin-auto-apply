import { dormir, env } from './config.mjs';
import { log } from './log.mjs';
import { estaLogado } from './browser.mjs';

/**
 * Login manual, uma vez só. Seus cookies ficam no volume chrome-profile.
 * O bot NUNCA guarda sua senha — você digita no browser pelo VNC.
 */
export async function login(page) {
  const porta = process.env.PORTA_VNC || 7900;

  if (await estaLogado(page)) {
    log.ok('Você já está logado. Nada a fazer.');
    return true;
  }

  await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded' });

  console.log('');
  console.log('┌' + '─'.repeat(68) + '┐');
  console.log('│  FAÇA O LOGIN NO LINKEDIN                                          │');
  console.log('│                                                                    │');
  console.log(`│  1. Abra no seu browser:  http://localhost:${String(porta).padEnd(24)}│`);
  console.log('│  2. Faça login na tela do LinkedIn que aparecer                    │');
  console.log('│  3. Resolva qualquer verificação (2FA, e-mail, CAPTCHA)            │');
  console.log('│                                                                    │');
  console.log('│  Sua senha é digitada direto no browser. O bot não vê e não salva. │');
  console.log('│  A sessão fica no volume do Docker: login só desta vez.            │');
  console.log('└' + '─'.repeat(68) + '┘');
  console.log('');

  const minutos = env.loginTimeoutMin;
  log.info(`aguardando o login (até ${minutos} minutos — LOGIN_TIMEOUT_MIN no .env)...`);

  for (let i = 0; i < minutos * 6; i++) {
    await dormir(10_000);
    const url = page.url();
    if (!/\/login|\/checkpoint\/|\/uas\//.test(url)) {
      await dormir(2000);
      if (await estaLogado(page)) {
        log.ok('✓ Login feito e salvo. Agora rode: docker compose run --rm bot descobrir');
        return true;
      }
    }
    if (i % 6 === 0 && i > 0) log.dim(`   ... ainda esperando (${i / 6} min)`);
  }

  log.erro('tempo esgotado. Rode de novo: docker compose run --rm --service-ports bot login');
  return false;
}
