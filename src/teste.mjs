// Testes das partes puras — rode antes de ligar MODO=real.
//   node src/teste.mjs
import { pontuar } from './avaliar.mjs';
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

teste('pergunta de pretensão salarial NÃO tem resposta (vai pra revisão manual)', () => {
  const r = buscarResposta('Qual sua pretensão salarial?');
  verdade(r.achou, 'a regra existe');
  igual(r.valor, null, 'precisa estar null até você definir a faixa:');
});

teste('pergunta de inglês NÃO tem resposta até você preencher', () => {
  const r = buscarResposta('Qual seu nível de inglês?');
  igual(r.valor, null);
});

teste('tecnologia que ele não usou responde 0, não o tempo de carreira', () => {
  igual(buscarResposta('Quantos anos de experiência com Kubernetes?').valor, '0');
  igual(buscarResposta('Quantos anos de experiência com Java?').valor, '0');
  igual(buscarResposta('Years of experience with AWS?').valor, '0');
});

teste('"java" não casa dentro de "javascript"', () => {
  igual(buscarResposta('Quantos anos de experiência com JavaScript?').valor, '1');
});

teste('stack real responde o tempo de carreira', () => {
  igual(buscarResposta('Quantos anos de experiência com TypeScript?').valor, '1');
  igual(buscarResposta('Quantos anos de experiência com NestJS?').valor, '1');
});

teste('pergunta genérica de experiência ainda funciona', () => {
  igual(buscarResposta('Quantos anos de experiência você tem?').valor, '1');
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
