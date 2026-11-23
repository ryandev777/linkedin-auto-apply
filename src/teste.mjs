// Testes das partes puras — rode antes de ligar MODO=real.
//   node src/teste.mjs
import { pontuar, pareceIngles } from './avaliar.mjs';
import { buscarResposta, casarOpcao } from './formulario.mjs';
import { perfil, intervaloComJitter, dentroDaJanela, env } from './config.mjs';

let ok = 0;
let falhou = 0;

function teste(nome, fn) {
  try {
    fn();
    console.log('  \x1b[32m✓\x1b[0m ' + nome);
    ok++;
  } catch (e) {
    console.log('  \x1b[31m✗\x1b[0m ' + nome + '\n      ' + e.message);
    falhou++;
  }
}

const igual = (a, b, msg) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error((msg || '') + ` esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
  }
};
const verdade = (v, msg) => {
  if (!v) throw new Error(msg || 'esperava verdadeiro');
};

console.log('\nSCORE\n');

teste('vaga alinhada (node/nest/postgres, remoto, júnior) tem score alto', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Backend Node.js Júnior',
    local: 'Remoto',
    texto: 'TypeScript, Node.js, NestJS, PostgreSQL, Docker, RabbitMQ, testes com Jest',
  });
  verdade(r.score >= 70, 'score veio ' + r.score);
  verdade(r.prioridade === 'ALTA');
});

teste('vaga sênior presencial fora da cidade é rebaixada', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Java Sênior',
    local: 'São Paulo, SP (presencial)',
    texto: 'Java, Spring Boot, Oracle, 8 anos de experiência, inglês avançado',
  });
  verdade(r.score < 30, 'score veio ' + r.score);
});

teste('estágio remoto na stack dele é aceito', () => {
  const r = pontuar(perfil, {
    titulo: 'Estágio em Desenvolvimento de Software',
    local: 'Brasil (Remoto)',
    texto: 'Estágio para atuar com JavaScript, React, Node.js e PostgreSQL. Cursando a partir do 3º semestre.',
  });
  verdade(!r.descartar, 'não deveria descartar estágio');
  verdade(r.notas.some((n) => n.includes('estágio')), 'notas: ' + r.notas.join(' | '));
  verdade(r.score >= 55, 'score veio ' + r.score + ' — abaixo do mínimo da fila');
});

teste('estágio presencial continua descartado (só remoto)', () => {
  const r = pontuar(perfil, {
    titulo: 'Estágio em Desenvolvimento',
    local: 'São Paulo, SP (Presencial)',
    texto: 'Estágio com React e Node.js.',
  });
  verdade(r.descartar, 'presencial deveria cair mesmo sendo estágio');
});

teste('"Sr" sem ponto é reconhecido como sênior', () => {
  const r = pontuar(perfil, {
    titulo: 'Analista desenvolvedor Full Stack Sr (Node js + React)',
    local: 'Brasil (Remoto)',
    texto: 'Node.js, React, TypeScript, PostgreSQL.',
  });
  verdade(
    r.notas.some((n) => n.includes('sênior') || n.includes('senior')),
    'deveria penalizar por sênior; notas: ' + r.notas.join(' | ')
  );
});

teste('vaga híbrida é descartada — híbrido exige ir ao escritório', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack Júnior',
    local: 'Fortaleza, CE (Híbrido)',
    texto: 'Node.js, React, TypeScript, NestJS, PostgreSQL.',
  });
  verdade(r.descartar, 'híbrida deveria ser descartada; notas: ' + r.notas.join(' | '));
});

teste('vaga presencial é descartada mesmo na cidade dele', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Backend Júnior',
    local: 'Fortaleza, CE (Presencial)',
    texto: 'Node.js, NestJS, TypeScript, PostgreSQL, Docker.',
  });
  verdade(r.descartar, 'presencial deveria ser descartada; notas: ' + r.notas.join(' | '));
});

teste('menção solta a "remoto" no texto não dá bônus a vaga presencial', () => {
  // era assim que uma vaga híbrida em São Paulo tirava 72
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack Júnior',
    local: 'São Paulo, SP (Híbrido)',
    texto: 'Node.js, React, TypeScript. O time tem reuniões remotas e trabalho remoto ocasional.',
  });
  verdade(
    r.descartar && !r.notas.some((n) => n.includes('+10 remoto')),
    'não pode ganhar bônus de remoto; notas: ' + r.notas.join(' | ')
  );
});

teste('vaga realmente remota continua ganhando o bônus', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Backend Node.js Júnior',
    local: 'Brasil (Remoto)',
    texto: 'Node.js, NestJS, TypeScript, PostgreSQL, Docker.',
  });
  verdade(r.notas.some((n) => n.includes('+10 remoto')), 'notas: ' + r.notas.join(' | '));
});

teste('banco de talentos é descartado de cara', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack',
    local: 'Remoto',
    texto: 'Banco de talentos para futuras oportunidades. React, Node.',
  });
  verdade(r.descartar, 'deveria descartar');
  igual(r.score, 0);
});

teste('skill que ele não tem entra em "faltam", não em "batem"', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack',
    local: 'Remoto',
    texto: 'React, Node.js, Kubernetes, Kafka',
  });
  verdade(r.faltam.includes('kubernetes'));
  verdade(r.faltam.includes('kafka'));
  verdade(r.batem.some((b) => b.skill === 'react'));
});

console.log('\nRESPOSTAS DE FORMULÁRIO\n');

teste('pergunta de anos de experiência tem resposta', () => {
  const r = buscarResposta('Quantos anos de experiência você tem com desenvolvimento?');
  verdade(r.achou, 'não achou regra');
  verdade(r.valor !== null && r.valor !== undefined);
});

teste('pretensão salarial CLT responde 2500', () => {
  igual(buscarResposta('Qual sua pretensão salarial?').valor, '2500');
  igual(buscarResposta('Expectativa de remuneração').valor, '2500');
});

teste('pretensão como PJ é maior que a CLT', () => {
  // PJ tira do valor INSS, imposto e contador, e não tem 13º/férias/FGTS
  igual(buscarResposta('Qual sua pretensão de valor mensal como PJ? (mensal)').valor, '3500');
  igual(buscarResposta('Valor hora como pessoa jurídica').valor, '3500');
  verdade(
    Number(buscarResposta('Pretensão como PJ').valor) > Number(buscarResposta('Pretensão salarial').valor),
    'PJ precisa ser maior que CLT'
  );
});

teste('pergunta de inglês NÃO tem resposta (vagas assim são descartadas antes)', () => {
  igual(buscarResposta('Qual seu nível de inglês?').valor, null);
});

teste('banco relacional responde Sim — é o Postgres dele', () => {
  igual(buscarResposta('Possui experiência com SQL?').valorSimNao, 'Sim');
  igual(buscarResposta('Qual seu nível de PostgreSQL?').valor, '2');
  igual(buscarResposta('Experiência com bancos de dados?').valorSimNao, 'Sim');
});

teste('NoSQL responde Não — ele não usou', () => {
  igual(buscarResposta('Possui experiência com MongoDB?').valorSimNao, 'Não');
  igual(buscarResposta('Experiência com Redis?').valor, '0');
});

teste('tecnologia escrita por extenso também é reconhecida', () => {
  // "AWS" e "Amazon Web Services" são a mesma coisa; a sigla sozinha não basta
  igual(buscarResposta('Há quantos anos você já usa Amazon Web Services no trabalho?').valor, '0');
  igual(buscarResposta('Experiência com Google Cloud?').valorSimNao, 'Não');
});

teste('processamento assíncrono responde Sim — é o RabbitMQ dele', () => {
  igual(buscarResposta('Possui experiência com processamento assíncrono?').valorSimNao, 'Sim');
  igual(buscarResposta('Já trabalhou com mensageria?').valorSimNao, 'Sim');
});

teste('pipeline de dados responde Não — ele não fez engenharia de dados', () => {
  igual(buscarResposta('Experiência com pipelines de dados?').valorSimNao, 'Não');
  igual(buscarResposta('Já usou Airflow?').valor, '0');
});

teste('perguntas combinadas respondem Sim (decisão dele, 23/11/2026)', () => {
  igual(buscarResposta('Possui experiência com bancos de dados SQL e NoSQL?').valorSimNao, 'Sim');
  igual(
    buscarResposta('Possui experiência com pipelines de dados e processamento assíncrono?').valorSimNao,
    'Sim'
  );
});

teste('stack principal responde 2 anos', () => {
  igual(buscarResposta('Quantos anos de experiência com JavaScript/TypeScript e Node.js?').valor, '2');
  igual(buscarResposta('Quanto tempo com React.js e Next.js?').valor, '2');
});

teste('toda a stack responde 2 anos', () => {
  igual(buscarResposta('Quantos anos com Docker?').valor, '2');
  igual(buscarResposta('Experiência com PostgreSQL?').valor, '2');
  igual(buscarResposta('Quantos anos de experiência você tem como desenvolvedor?').valor, '2');
  igual(buscarResposta('Experiência com mensageria?').valor, '2');
});

teste('toda tecnologia do CV responde 2 anos', () => {
  for (const t of [
    'Keycloak', 'NGINX', 'TanStack', 'Styled Components', 'Axios', 'PWA',
    'API Gateway', 'Supabase', 'IndexedDB', 'DDD', 'TypeORM', 'Prisma', 'Express', 'Tailwind',
  ]) {
    igual(buscarResposta('Quantos anos de experiência com ' + t + '?').valor, '2', t + ':');
  }
});

teste('"2 anos em tudo" NÃO vale para o que ele nunca usou', () => {
  // afirmar 2 anos de Java ou Kubernetes seria pego na primeira conversa
  igual(buscarResposta('Quantos anos com Java?').valor, '0');
  igual(buscarResposta('Quantos anos com Kubernetes?').valor, '0');
  igual(buscarResposta('Há quantos anos usa Amazon Web Services?').valor, '0');
});

teste('tecnologia que ele não usou responde 0, não o tempo de carreira', () => {
  igual(buscarResposta('Quantos anos de experiência com Kubernetes?').valor, '0');
  igual(buscarResposta('Quantos anos de experiência com Java?').valor, '0');
  igual(buscarResposta('Years of experience with AWS?').valor, '0');
});

teste('"java" não casa dentro de "javascript"', () => {
  // o importante aqui é NÃO cair na regra de "tecnologias que ele não usou"
  igual(buscarResposta('Quantos anos de experiência com JavaScript?').valor, '2');
});

teste('stack principal responde 2 anos também nas perguntas isoladas', () => {
  igual(buscarResposta('Quantos anos de experiência com TypeScript?').valor, '2');
  igual(buscarResposta('Quantos anos de experiência com NestJS?').valor, '2');
});

teste('pergunta genérica de experiência ainda funciona', () => {
  igual(buscarResposta('Quantos anos de experiência você tem?').valor, '2');
});

teste('Sim/Não usa valorSimNao em vez do número', () => {
  igual(buscarResposta('Você tem experiência com Kubernetes?').valorSimNao, 'Não');
  igual(buscarResposta('Você tem experiência com React?').valorSimNao, 'Sim');
});

teste('pergunta totalmente desconhecida não acha regra nenhuma', () => {
  const r = buscarResposta('Você tem carteira de habilitação categoria D e disponibilidade para dirigir van?');
  verdade(!r.achou, 'não deveria achar — isso vira revisão manual');
});

teste('autorização de trabalho responde Sim', () => {
  igual(buscarResposta('Você está autorizado a trabalhar no Brasil?').valor, 'Sim');
});

teste('patrocínio de visto responde Não', () => {
  igual(buscarResposta('Você precisa de patrocínio de visto?').valor, 'Não');
});

console.log('\nFILTRO DE INGLÊS\n');

const VAGA_PT = `Estamos buscando uma pessoa desenvolvedora para atuar no nosso time de
plataforma. Você vai trabalhar com o desenvolvimento de APIs em Node.js e NestJS, com banco de
dados PostgreSQL. Procuramos alguém com experiência em TypeScript e conhecimento de Docker.
A nossa equipe é distribuída e a vaga é remota para todo o Brasil. Oferecemos plano de saúde,
vale refeição e auxílio home office. Venha fazer parte da nossa empresa e do nosso time.`;

const VAGA_EN = `We are looking for a developer to join our platform team. You will work with the
development of APIs in Node.js and NestJS, with a PostgreSQL database. We are looking for someone
with experience in TypeScript and knowledge of Docker. Our team is distributed and this role is
remote. The requirements for this position are listed below and we will review your skills.`;

teste('descrição em português não é marcada como inglês', () => verdade(!pareceIngles(VAGA_PT)));
teste('descrição em inglês é detectada', () => verdade(pareceIngles(VAGA_EN)));
teste('texto curto demais não é classificado', () => verdade(!pareceIngles('Node.js developer')));

teste('vaga que exige inglês avançado é descartada', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack Júnior',
    local: 'Remoto',
    texto: 'React, Node.js, PostgreSQL. Requisitos: inglês avançado para reuniões com o cliente.',
  });
  verdade(r.descartar, 'deveria descartar');
});

teste('vaga que pede só inglês básico NÃO é descartada', () => {
  const r = pontuar(perfil, {
    titulo: 'Desenvolvedor Full Stack Júnior',
    local: 'Remoto',
    texto: 'React, Node.js, PostgreSQL, Docker, NestJS. Desejável inglês básico para leitura de documentação.',
  });
  verdade(!r.descartar, 'não deveria descartar inglês básico');
});

console.log('\nCASAMENTO DE OPÇÕES\n');

teste('casa exato', () => igual(casarOpcao(['Sim', 'Não'], 'Sim'), 'Sim'));
teste('casa parcial', () => igual(casarOpcao(['Sim, tenho', 'Não tenho'], 'Sim'), 'Sim, tenho'));
teste('casa Sim -> Yes', () => igual(casarOpcao(['Yes', 'No'], 'Sim'), 'Yes'));
teste('casa Não -> No', () => igual(casarOpcao(['Yes', 'No'], 'Não'), 'No'));
teste('não casa o que não existe', () => igual(casarOpcao(['Yes', 'No'], 'Talvez'), null));
teste('casa nível de escolaridade parcial', () =>
  verdade(casarOpcao(['Ensino Superior Incompleto', 'Ensino Médio'], 'Ensino Superior Incompleto (cursando)')));

console.log('\nRITMO\n');

teste('jitter mantém o intervalo na faixa esperada', () => {
  const base = env.intervaloMinutos * 60_000;
  const min = base * (1 - env.jitter);
  const max = base * (1 + env.jitter);
  for (let i = 0; i < 500; i++) {
    const v = intervaloComJitter();
    verdade(v >= min - 1 && v <= max + 1, `${v} fora de [${min}, ${max}]`);
  }
});

teste('jitter realmente varia (não é intervalo fixo)', () => {
  const vals = new Set(Array.from({ length: 50 }, () => intervaloComJitter()));
  verdade(vals.size > 40, 'variação baixa demais: ' + vals.size + ' valores distintos em 50');
});

teste('janela de horário aceita dentro e rejeita fora', () => {
  const antes = env.janelaHorario;
  env.janelaHorario = '08:00-20:00';
  const as = (h, m = 0) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  };
  verdade(dentroDaJanela(as(12)), '12h deveria estar dentro');
  verdade(!dentroDaJanela(as(3)), '3h deveria estar fora');
  verdade(!dentroDaJanela(as(22)), '22h deveria estar fora');
  env.janelaHorario = antes;
});

teste('janela que cruza a meia-noite funciona', () => {
  const antes = env.janelaHorario;
  env.janelaHorario = '22:00-06:00';
  const as = (h) => {
    const d = new Date();
    d.setHours(h, 0, 0, 0);
    return d;
  };
  verdade(dentroDaJanela(as(23)));
  verdade(dentroDaJanela(as(2)));
  verdade(!dentroDaJanela(as(12)));
  env.janelaHorario = antes;
});

console.log('\nCONFIGURAÇÃO\n');

teste('perfil tem as chaves que o score usa', () => {
  for (const k of ['skills', 'cargosAlvo', 'localidade', 'senioridade', 'experiencias']) {
    verdade(perfil[k] !== undefined, 'falta "' + k + '" em perfil.json');
  }
  for (const k of ['core', 'fortes', 'familiar']) {
    verdade(Array.isArray(perfil.skills[k]), 'skills.' + k + ' precisa ser lista');
  }
});

teste('nenhuma regra de respostas.json tem regex inválida', async () => {
  const { respostas } = await import('./config.mjs');
  for (const r of respostas.regras) {
    if (!r.quando) continue;
    new RegExp(r.quando, 'i');
  }
});

console.log('');
console.log(falhou ? `\x1b[31m${falhou} falha(s)\x1b[0m, ${ok} ok` : `\x1b[32mtodos os ${ok} testes passaram\x1b[0m`);
console.log('');
process.exit(falhou ? 1 : 0);
