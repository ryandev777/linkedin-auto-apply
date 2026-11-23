// Score de fit entre o seu perfil e uma vaga. Usado pelo bot e pelo pipeline manual.

export const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// chave canônica -> termos como aparecem nas descrições de vaga
export const TECH = {
  typescript: ['typescript', ' ts ', 'type script'],
  javascript: ['javascript', 'java script', ' js ', 'es6', 'ecmascript'],
  nodejs: ['node.js', 'nodejs', 'node js', ' node '],
  nestjs: ['nestjs', 'nest.js', 'nest js'],
  express: ['express'],
  react: ['react', 'reactjs', 'react.js'],
  nextjs: ['next.js', 'nextjs', 'next js'],
  vue: ['vue', 'vuejs', 'nuxt'],
  angular: ['angular'],
  svelte: ['svelte'],
  'react-native': ['react native', 'react-native'],
  flutter: ['flutter', 'dart'],
  postgresql: ['postgres', 'postgresql', 'psql'],
  mysql: ['mysql', 'mariadb'],
  mongodb: ['mongo', 'mongodb'],
  redis: ['redis'],
  sqlserver: ['sql server', 'sqlserver', 't-sql'],
  oracle: ['oracle db', 'plsql', 'pl/sql'],
  typeorm: ['typeorm'],
  prisma: ['prisma'],
  sequelize: ['sequelize'],
  knex: ['knex'],
  docker: ['docker', 'container'],
  kubernetes: ['kubernetes', 'k8s'],
  aws: ['aws', 'amazon web services', 'ec2', ' s3 ', 'lambda'],
  azure: ['azure'],
  gcp: ['gcp', 'google cloud'],
  terraform: ['terraform'],
  cicd: ['ci/cd', 'ci cd', 'github actions', 'gitlab ci', 'jenkins', 'pipeline de deploy'],
  git: [' git ', 'github', 'gitlab', 'bitbucket', 'versionamento'],
  rest: ['rest', 'restful', 'api rest'],
  graphql: ['graphql', 'apollo'],
  grpc: ['grpc'],
  rabbitmq: ['rabbitmq', 'rabbit mq'],
  kafka: ['kafka'],
  sqs: ['sqs', 'sns'],
  mensageria: ['mensageria', 'fila de mensagens', 'message broker', 'event driven', 'orientado a eventos'],
  microsservicos: ['microsservic', 'microservic', 'micro servic'],
  ddd: ['ddd', 'domain driven', 'domain-driven'],
  'clean-arch': ['clean architecture', 'arquitetura limpa', 'hexagonal', 'solid'],
  tdd: ['tdd', 'teste unitario', 'testes unitarios', 'jest', 'vitest', 'cypress', 'playwright', 'testes automatizados'],
  pwa: ['pwa', 'progressive web'],
  tailwind: ['tailwind'],
  'styled-components': ['styled components', 'styled-components'],
  sass: ['sass', 'scss', 'less'],
  tanstack: ['tanstack', 'react query', 'react-query'],
  redux: ['redux', 'zustand', 'mobx'],
  axios: ['axios'],
  html: ['html5', ' html '],
  css: ['css3', ' css '],
  nginx: ['nginx'],
  linux: ['linux', 'unix', 'shell script', 'bash'],
  keycloak: ['keycloak'],
  oauth: ['oauth', 'jwt', 'openid', 'sso', 'autenticac'],
  'api-gateway': ['api gateway', 'kong', 'bff'],
  indexeddb: ['indexeddb', 'indexdb'],
  supabase: ['supabase', 'firebase'],
  latex: ['latex'],
  python: ['python', 'django', 'flask', 'fastapi'],
  java: [' java ', 'spring boot', 'spring'],
  csharp: ['c#', '.net', 'dotnet', 'asp.net'],
  php: [' php ', 'laravel', 'symfony'],
  ruby: ['ruby on rails', ' rails '],
  go: ['golang', ' go lang '],
  rust: [' rust '],
  scrum: ['scrum', 'agil', 'agile', 'kanban', 'jira'],
  ingles: ['ingles', 'english', 'fluent', 'advanced english', 'ingles avancado'],
  'bi-dados': ['power bi', 'etl', 'data warehouse', 'airflow'],
  seguranca: ['lgpd', 'owasp', 'seguranca da informacao'],
  observabilidade: ['grafana', 'prometheus', 'datadog', 'sentry', 'observabilidade', 'new relic'],
};

/**
 * A descrição está escrita em inglês?
 * Uma vaga descrita em inglês exige inglês na prática, mesmo quando não diz.
 * Heurística por palavras funcionais, que são as mais frequentes em qualquer
 * texto e não aparecem em nomes de tecnologia.
 */
export function pareceIngles(texto) {
  const t = ' ' + norm(texto).replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ') + ' ';
  // medir em palavras, não em caracteres: é o que determina se há amostra
  // suficiente para a contagem de palavras funcionais ser significativa
  if (t.trim().split(' ').filter(Boolean).length < 40) return false;

  const contar = (palavras) =>
    palavras.reduce((n, p) => n + (t.split(' ' + p + ' ').length - 1), 0);

  const pt = contar([
    'de', 'da', 'do', 'que', 'para', 'com', 'nao', 'uma', 'voce', 'sua', 'ser',
    'como', 'mais', 'nossa', 'nosso', 'experiencia', 'conhecimento', 'vaga',
    'equipe', 'desenvolvimento', 'trabalho', 'empresa', 'atuar',
  ]);
  const en = contar([
    'the', 'and', 'you', 'with', 'for', 'our', 'will', 'are', 'this', 'that',
    'have', 'your', 'from', 'they', 'their', 'experience', 'requirements',
    'skills', 'team', 'role', 'we', 'is', 'to',
  ]);

  return en > pt * 1.5 && en >= 10;
}

export function detectarTech(texto) {
  const t = ' ' + norm(texto).replace(/\s+/g, ' ') + ' ';
  const achados = new Set();
  for (const [canon, termos] of Object.entries(TECH)) {
    for (const termo of termos) {
      if (t.includes(norm(termo))) {
        achados.add(canon);
        break;
      }
    }
  }
  return [...achados];
}

export const VALOR = { core: 1, fortes: 0.85, familiar: 0.5 };

export function nivelSkill(perfil, canon) {
  if (perfil.skills.core.includes(canon)) return 'core';
  if (perfil.skills.fortes.includes(canon)) return 'fortes';
  if (perfil.skills.familiar.includes(canon)) return 'familiar';
  return null;
}

/**
 * @param {object} perfil  config/perfil.json
 * @param {{titulo?:string, empresa?:string, local?:string, texto?:string}} vaga
 */
export function pontuar(perfil, vaga) {
  const textoTudo = [vaga.titulo, vaga.empresa, vaga.local, vaga.texto].filter(Boolean).join('\n');
  const t = norm(textoTudo);
  const reqs = detectarTech(textoTudo);

  const batem = [];
  const faltam = [];
  let soma = 0;

  for (const r of reqs) {
    const nv = nivelSkill(perfil, r);
    if (nv) {
      batem.push({ skill: r, nivel: nv });
      soma += VALOR[nv];
    } else {
      faltam.push(r);
    }
  }

  const cobertura = reqs.length ? soma / reqs.length : 0;
  let score = cobertura * 70;
  const notas = [];

  const titulo = norm(vaga.titulo || '');
  if (perfil.cargosAlvo.some((c) => titulo.includes(norm(c)))) {
    score += 15;
    notas.push('+15 título alinhado');
  } else if (titulo) {
    notas.push('0 título fora dos cargos-alvo');
  }

  // A localidade sai do CAMPO de local, não do texto da vaga. Misturar os dois
  // fazia qualquer menção solta a "remoto" no meio da descrição dar bônus de
  // remoto a uma vaga presencial em outra cidade. Só se o campo estiver vazio
  // é que caímos no texto.
  const loc = norm(vaga.local || '') || norm(vaga.texto || '');
  const ehRemoto = /remot|home office|anywhere/.test(loc);
  const ehHibrido = /hibrido|hybrid/.test(loc);
  const cidadeOk = [...perfil.localidade.hibrido, ...perfil.localidade.presencial].some((c) =>
    loc.includes(norm(c))
  );

  let localReprovado = false;

  if (perfil.localidade.somenteRemoto) {
    // Híbrido conta como presencial: continua exigindo ir ao escritório, e
    // muitas vagas se anunciam como "Remoto (Híbrido)". Sem informação de
    // local, deixa passar e o score decide.
    if (ehRemoto && !ehHibrido) {
      score += 10;
      notas.push('+10 remoto');
    } else if (loc) {
      localReprovado = true;
      notas.push('✗ descartada: não é 100% remota');
    }
  } else if (ehRemoto && perfil.localidade.remoto) {
    score += 10;
    notas.push('+10 remoto');
  } else if (cidadeOk) {
    score += 10;
    notas.push('+10 na sua cidade');
  } else if (/presencial|hibrido/.test(loc)) {
    score -= 25;
    notas.push('-25 presencial fora da sua cidade');
  }

  // "sr" aparece sem ponto com frequência ("Full Stack Sr", "FULLSTACK SR,")
  const senior = /\b(senior|sr\.?|especialista|staff|principal|tech lead|arquiteto)\b/.test(t);
  const pleno = /\b(pleno|mid level|mid-level)\b/.test(t);
  const junior = /\b(junior|jr\.?|trainee|iniciante|primeiro emprego)\b/.test(t);
  const estagio = /\b(estagio|estagiario|internship)\b/.test(t);

  if (perfil.senioridade === 'junior') {
    if (estagio && !perfil.aceitaEstagio) {
      score -= 20;
      notas.push('-20 é estágio');
    } else if (estagio) {
      score += 5;
      notas.push('+5 estágio');
    } else if (junior) {
      score += 5;
      notas.push('+5 júnior/trainee');
    } else if (senior && !junior) {
      score -= 20;
      notas.push('-20 sênior');
    } else if (pleno) {
      score -= 5;
      notas.push('-5 pleno');
    }
  }

  let descartar = localReprovado;
  for (const ex of perfil.excluir || []) {
    try {
      if (new RegExp(ex.regex, 'i').test(t)) {
        if (ex.descartar) {
          descartar = true;
          notas.push('✗ descartada: ' + ex.termo);
        } else {
          score -= 12;
          notas.push('-12 ' + ex.termo);
        }
      }
    } catch {
      /* regex inválida no perfil.json */
    }
  }

  if (descartar) score = 0;
  score = Math.max(0, Math.min(100, Math.round(score)));
  const prioridade = descartar ? 'descartar' : score >= 70 ? 'ALTA' : score >= 50 ? 'média' : 'baixa';

  return { score, prioridade, cobertura, batem, faltam, reqs, notas, descartar };
}
