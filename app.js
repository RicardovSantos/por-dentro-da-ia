import { Cerebro, corDaCamada } from './cerebro.js';
import { INSTRUCAO, Pecas, SEM_MEMORIA, sortear } from './ia.js';
import { abrirPasso } from './trilha.js';

const $ = (id) => document.getElementById(id);
const AQUI = new URL('.', import.meta.url);
const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;

const FASES = [
  { nome: 'Ler', ate: 0.12, dica: 'Quebra o texto em peças (tokens) e troca cada uma por números' },
  { nome: 'Pensar', ate: 0.64, dica: 'Passa os números pelas camadas de neurônios. Não consulta internet nem arquivo' },
  { nome: 'Pontuar', ate: 0.82, dica: 'Dá uma nota para cada peça que ela conhece: o quanto combina como próxima' },
  { nome: 'Escolher', ate: 1, dica: 'Escolhe uma peça. Quem tem mais chance ganha quase sempre' },
];
const VELOCIDADES = [
  { nome: 'Aula', ms: 26000 },
  { nome: 'Normal', ms: 8000 },
  { nome: 'Rápido', ms: 900 },
];
const EXEMPLOS = [
  { nome: 'capital', pergunta: 'Qual é a capital do Brasil?' },
  { nome: 'ceu', pergunta: 'Por que o céu é azul?' },
  { nome: 'peso', pergunta: 'O que pesa mais, 1 kg de ferro ou 1 kg de algodão?' },
];
const TAMANHOS = [
  ['Esta aqui', '490 milhões', 0.49],
  ['GPT-2, de 2019', '1,5 bilhão', 1.5],
  ['GPT-3, de 2020', '175 bilhões', 175],
  ['Llama 3.1, de 2024', '405 bilhões', 405],
];
const FILEIRAS = 6;
const MAIS_LONGA = 160;

let ficha;
let pecas;
let tamanhos;
let cerebro;
/** O que está na tela: a pergunta, os passos já calculados e em que ponto do passo estamos. */
let conversa = { pergunta: '', base: [], passos: [], gravada: true, ousadia: 0.2 };
let i = 0;
let t = 0;
let tocando = true;
let velocidade = 1;
let ligada = false;
let ligando = null;
let vezDaConversa = 0;
let pedindo = false;
/** A última pergunta feita, mesmo que a tela ainda mostre a anterior. */
let pedida = '';
const desligadas = new Set();
let selecionado;
let lugares = { chips: [], fileiras: [] };

// Textos

const porcento = (p) =>
  p >= 0.9995
    ? '100%'
    : p < 0.001
      ? 'menos de 0,1%'
      : `${(p * 100).toLocaleString('pt-BR', { maximumFractionDigits: p < 0.1 ? 1 : 0 })}%`;
const numero = (n, casas = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: casas });

/** Uma peça escrita para gente ler. */
function nome(id) {
  if (id === ficha.fim) return 'fim da resposta';
  if (pecas.byte(id) > 127) return 'pedaço de símbolo';
  const texto = pecas.texto(id);
  const limpo = texto.replace(/\p{Cc}/gu, '').trim();
  if (!limpo) return texto.includes('\n') ? 'nova linha' : 'espaço';
  return limpo;
}
/** Com reticências quando a peça gruda na palavra de antes. */
const nomeSolto = (id) =>
  /^[\p{L}\p{N}]/u.test(pecas.texto(id)) && i > 0 && id !== ficha.fim ? `…${nome(id)}` : nome(id);

const criar = (tipo, dados = {}, ...filhos) => {
  const e = document.createElement(tipo);
  const { estilo, ...resto } = dados;
  Object.assign(e, resto);
  for (const [k, v] of Object.entries(estilo ?? {})) e.style.setProperty(k, v);
  e.append(...filhos);
  return e;
};
/** Monta uma frase em que o que está entre asteriscos sai em negrito. */
const frase = (texto) => texto.split('*').map((p, k) => (k % 2 ? criar('b', { textContent: p }) : p));

/** Só mexe na página se o texto mudou: escrever o mesmo a cada quadro custa caro no celular. */
const escrever = (e, texto) => {
  if (e.textContent !== texto) e.textContent = texto;
};

function avisar(texto, erro = false) {
  $('estado').textContent = texto;
  $('estado').classList.toggle('erro', erro);
}

// Fases

const faseDe = (x) =>
  Math.max(
    0,
    FASES.findIndex((f) => x < f.ate),
  );
const comecoDe = (f) => (f ? FASES[f - 1].ate : 0);
const dentro = (f) => Math.min(1, Math.max(0, (t - comecoDe(f)) / (FASES[f].ate - comecoDe(f))));
const passoAtual = () => conversa.passos[i];
/** Até que camada o pensamento já chegou, de 0 ao total e um pouco. */
const frente = () => dentro(1) * (ficha.camadas + 0.6) + (t >= FASES[1].ate ? 1.5 : 0);
const camadaAgora = () => Math.min(ficha.camadas - 1, Math.floor(dentro(1) * (ficha.camadas + 0.6)));

/** Tocando depressa, a frase fala de uma camada a cada quatro. Senão ela troca antes de dar para ler. */
const camadaNarrada = () => {
  const c = camadaAgora();
  return tocando && velocidade && c < ficha.camadas - 1 ? c - (c % 4) : c;
};

// O que ela lê

const GRUPOS = ['Antes de tudo', 'A pergunta', 'A resposta dela'];
const chips = () => [...$('lido').querySelectorAll('.peca')];

function agrupar(ids) {
  const itens = [];
  const n = conversa.base.length;
  const cercada =
    pecas.antes.every((id, k) => ids[k] === id) &&
    pecas.depois.every((id, k) => ids[n - pecas.depois.length + k] === id);
  for (let k = 0; k < ids.length; k++) {
    const grupo = k >= n ? 2 : 1;
    if (cercada && k === 0) {
      const dica = `Vai antes de toda pergunta: “${INSTRUCAO}”`;
      itens.push({ grupo: 0, de: 0, ate: pecas.antes.length, marca: 'instrução escondida', dica });
      k = pecas.antes.length - 1;
    } else if (cercada && k === n - pecas.depois.length) {
      itens.push({ grupo, de: k, ate: n, marca: 'fim da pergunta' });
      k = n - 1;
    } else itens.push({ grupo, de: k, ate: k + 1, id: ids[k] });
  }
  return itens;
}

function mostrarLido() {
  const passo = passoAtual();
  const ids = idsAte(i);
  const itens = agrupar(ids);
  const gruda = (item) => item?.id !== undefined && !/^\s/.test(pecas.texto(item.id));
  const vizinho = (item, outro) => outro?.grupo === item.grupo && !outro.marca;
  const feitos = itens.map((item, k) => {
    const comeca = !gruda(item) || !vizinho(item, itens[k - 1]);
    const termina = !gruda(itens[k + 1]) || !vizinho(item, itens[k + 1]) || item.marca;
    const classe = ['peca', comeca && 'comeca', termina && 'termina', item.marca && 'marca'];
    return criar(
      'span',
      { className: classe.filter(Boolean).join(' '), title: item.dica ?? '' },
      item.marca ?? nome(item.id),
      criar('small', { textContent: item.marca ? `${item.ate - item.de} peças` : numero(item.id) }),
    );
  });
  $('lido').replaceChildren(
    ...GRUPOS.flatMap((nomeDoGrupo, g) => {
      const dentroDele = feitos.filter((_, k) => itens[k].grupo === g);
      if (!dentroDele.length) return [];
      const titulo = criar('h3', { textContent: nomeDoGrupo });
      return [criar('div', { className: `grupo grupo-${g}` }, titulo, ...dentroDele)];
    }),
  );
  $('lido').scrollTop = $('lido').scrollHeight;
  // Quanto cada pedaço foi olhado em cada camada. A primeira peça fica de fora: ela serve de descanso para a atenção.
  passo.olhares ??= Array.from({ length: ficha.camadas }, (_, c) => {
    const v = itens.map((item) => {
      let s = 0;
      for (let k = Math.max(1, item.de); k < item.ate; k++) s += passo.atencao[c * passo.n + k];
      return item.marca ? s / (item.ate - item.de) : s;
    });
    const maior = Math.max(...v) || 1;
    return v.map((x) => x / maior);
  });
  passo.itens = itens;
}

const idsAte = (k) => [...conversa.base, ...conversa.passos.slice(0, k).map((p) => p.escolhida)];

// O placar

/** O quadro tem um lugar para cada peça: 256 × 192. O lugar é sempre o mesmo e não quer dizer nada. */
const [COLUNAS, LINHAS] = [256, 192];
/** Espalha as peças. As de número parecido cairiam todas juntas. */
const ESPALHAR = 30377;
const lugarDa = (id) => {
  const k = (id * ESPALHAR) % (COLUNAS * LINHAS);
  return [((k % COLUNAS) + 0.5) / COLUNAS, (Math.floor(k / COLUNAS) + 0.5) / LINHAS];
};
const pincelGrade = $('grade').getContext('2d');
let gradeFeita = '';

/** Um ponto fraco para cada peça que ela conhece. */
const fundoDaGrade = (() => {
  const tela = new OffscreenCanvas(COLUNAS, LINHAS);
  const p = tela.getContext('2d');
  p.fillStyle = '#15122f';
  p.fillRect(0, 0, COLUNAS, LINHAS);
  p.fillStyle = '#4b4590';
  for (let y = 0; y < LINHAS; y++) for (let x = y % 2; x < COLUNAS; x += 2) p.fillRect(x, y, 1, 1);
  return tela;
})();

/** Escreve o nome ao lado do ponto, se couber sem cobrir outro nome. */
function etiqueta(p, id, w, h, usados, cor) {
  const texto = nomeSolto(id).slice(0, 16);
  const [x, y] = lugarDa(id).map((v, k) => v * [w, h][k]);
  const largura = p.measureText(texto).width + 10;
  const cabe = (a, b) =>
    a >= 2 &&
    b >= 2 &&
    a + largura <= w - 2 &&
    b + 20 <= h - 2 &&
    usados.every(([c, d, l]) => a + largura < c || a > c + l || b + 20 < d || b > d + 20);
  const lugar = [
    [x + 9, y - 10],
    [x - 9 - largura, y - 10],
    [x - largura / 2, y - 30],
    [x - largura / 2, y + 10],
  ].find(([a, b]) => cabe(a, b));
  if (!lugar) return;
  usados.push([...lugar, largura]);
  p.fillStyle = 'rgb(8 10 20 / 0.8)';
  p.beginPath();
  p.roundRect(...lugar, largura, 20, 4);
  p.fill();
  p.fillStyle = cor;
  p.fillText(texto, lugar[0] + 5, lugar[1] + 10.5);
}

function pintarGrade(passo) {
  const w = $('grade').clientWidth;
  const h = $('grade').clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const fase = faseDe(t);
  const varrido = Math.min(1, dentro(2) / 0.55);
  const cortado = t >= FASES[2].ate ? 1 : Math.max(0, (dentro(2) - 0.7) / 0.3);
  const saiu = dentro(3) > 0.55;
  const camada = fase === 1 ? camadaAgora() : -1;
  const chave = [
    vezDaConversa,
    i,
    passo.escolhida,
    varrido.toFixed(2),
    cortado.toFixed(1),
    saiu,
    camada,
    w,
    dpr,
  ].join();
  if (chave === gradeFeita || !w) return;
  gradeFeita = chave;
  const p = pincelGrade;
  if ($('grade').width !== Math.round(w * dpr)) {
    $('grade').width = Math.round(w * dpr);
    $('grade').height = Math.round(h * dpr);
  }
  p.setTransform(dpr, 0, 0, dpr, 0, 0);
  p.globalAlpha = 1;
  p.drawImage(fundoDaGrade, 0, 0, w, h);
  p.font = '13px B612, Verdana, sans-serif';
  p.textBaseline = 'middle';
  const ponto = (id, raio, cor, forca) => {
    const [x, y] = lugarDa(id);
    p.globalAlpha = forca;
    p.fillStyle = cor;
    p.beginPath();
    p.arc(x * w, y * h, raio, 0, 7);
    p.fill();
  };
  const usados = [];
  if (camada >= 0 && !desligadas.has(camada)) {
    // Antes da nota final só existem os três palpites da camada.
    const cor = `rgb(${corDaCamada(camada, ficha.camadas).join(' ')})`;
    for (const [id, chance] of passo.palpites[camada]) {
      ponto(id, 6 + 10 * chance, cor, 0.35);
      ponto(id, 2.5 + 3 * chance, '#f2f3fb', 0.95);
    }
    p.globalAlpha = 1;
    for (const [id] of passo.palpites[camada]) etiqueta(p, id, w, h, usados, '#f2f3fb');
  }
  if (!varrido) return;
  const { placar, placarIds } = passo;
  const menor = placar.at(-1);
  const alcance = placar[0] - menor || 1;
  const finais = passo.finalistas.length;
  // Da menor nota para a maior, para as fortes ficarem por cima.
  for (let k = placarIds.length - 1; k >= 0; k--) {
    const id = placarIds[k];
    if (lugarDa(id)[0] > varrido) continue;
    const v = (placar[k] - menor) / alcance;
    const some = k < finais ? 1 : 1 - 0.7 * cortado;
    if (v > 0.45) ponto(id, 3 + 9 * v ** 2, '#21bdf2', 0.28 * some);
    ponto(id, 0.7 + 3.6 * v ** 1.5, v > 0.6 ? '#f2f3fb' : '#5fb8f0', (0.3 + 0.7 * v) * some);
  }
  p.globalAlpha = 1;
  if (varrido < 1) return;
  if (saiu) etiqueta(p, passo.escolhida, w, h, usados, '#7fdcff');
  for (const [id] of passo.finalistas.slice(0, w < 220 ? 3 : 5))
    if (!saiu || id !== passo.escolhida) etiqueta(p, id, w, h, usados, '#f2f3fb');
}

/** A peça debaixo do dedo ou do mouse no quadro. */
let apontada;

function legendaDaGrade(fase) {
  const passo = passoAtual();
  if (apontada !== undefined) {
    const k = fase >= 2 ? passo.placarIds.indexOf(apontada) : -1;
    const onde =
      fase < 2
        ? 'ainda sem nota'
        : k < 0
          ? `fora das ${numero(passo.placarIds.length)} maiores notas`
          : `${k + 1}ª maior nota`;
    return `“${nome(apontada)}”: ${onde}.`;
  }
  if (fase === 0) return 'Cada ponto é uma peça que ela conhece. As notas chegam depois de ela pensar.';
  if (fase === 1) return `Os três palpites da camada ${camadaAgora() + 1}, antes da nota final.`;
  if (fase === 2) return 'Quanto maior e mais claro o ponto, maior a nota da peça.';
  return 'O círculo marca a peça escolhida. Passe o dedo ou o mouse para ver as outras.';
}

$('grade').onpointermove = $('grade').onpointerdown = (e) => {
  const passo = passoAtual();
  if (!passo) return;
  const r = $('grade').getBoundingClientRect();
  const [x, y] = [e.clientX - r.x, e.clientY - r.y];
  // Perto de um ponto forte vale o ponto. Senão, a peça que mora ali.
  const fortes = faseDe(t) >= 2 ? [...passo.placarIds.subarray(0, 60)] : [];
  const perto = fortes.find((id) => {
    const [a, b] = lugarDa(id);
    return Math.hypot(a * r.width - x, b * r.height - y) < 8;
  });
  const casa =
    Math.min(LINHAS - 1, Math.max(0, Math.floor((y / r.height) * LINHAS))) * COLUNAS +
    Math.min(COLUNAS - 1, Math.max(0, Math.floor((x / r.width) * COLUNAS)));
  apontada = perto ?? moradores()[casa];
  if (apontada >= pecas.pecas.length) apontada = undefined;
};
$('grade').onpointerleave = () => {
  apontada = undefined;
};
let casas;
/** Que peça mora em cada lugar do quadro. */
const moradores = () => {
  if (!casas) {
    casas = new Uint16Array(COLUNAS * LINHAS);
    for (let id = 0; id < casas.length; id++) casas[(id * ESPALHAR) % casas.length] = id;
  }
  return casas;
};

function mostrarPlacar() {
  const passo = passoAtual();
  const fileiras = passo.finalistas.slice(0, FILEIRAS);
  if (!fileiras.some(([id]) => id === passo.escolhida))
    fileiras[fileiras.length - 1] = passo.finalistas.find(([id]) => id === passo.escolhida);
  const podeTrocar = ligada && !conversa.gravada;
  $('finalistas').replaceChildren(
    ...fileiras.map(([id, p]) => {
      const b = criar(
        'button',
        {
          type: 'button',
          disabled: !podeTrocar,
          title: podeTrocar ? `Escrever “${nome(id)}” e continuar daqui` : '',
          estilo: { '--p': p },
          onclick: () => trocar(id),
        },
        criar('span', { textContent: nomeSolto(id) }),
        criar('span', { textContent: porcento(p) }),
      );
      b.dataset.id = id;
      return criar('li', {}, b);
    }),
  );
  $('fatias').replaceChildren(...passo.finalistas.map(([, p]) => criar('i', { estilo: { width: `${p * 100}%` } })));
  const { escolhida } = passo;
  const [x, y] = lugarDa(escolhida);
  $('alvo').style.left = `${x * 100}%`;
  $('alvo').style.top = `${y * 100}%`;
}

// As camadas

function montarCamadas() {
  $('camadas').replaceChildren(
    ...Array.from({ length: ficha.camadas }, (_, c) =>
      criar(
        'button',
        { type: 'button', onclick: () => virarCamada(c), estilo: { '--cor': corDaCamada(c, ficha.camadas).join(' ') } },
        criar('span', { textContent: c + 1 }),
        criar('b'),
      ),
    ),
  );
  marcarCamadas();
}

function marcarCamadas() {
  $('legenda-camadas').textContent = ligada
    ? 'O palpite de cada camada. Clique em uma para desligar.'
    : 'O palpite de cada camada';
  for (const [c, b] of [...$('camadas').children].entries()) {
    b.setAttribute('aria-pressed', String(!desligadas.has(c)));
    b.disabled = !ligada;
    b.title = !ligada
      ? 'Ligue a IA para poder desligar camadas'
      : desligadas.has(c)
        ? `Ligar a camada ${c + 1}`
        : `Desligar a camada ${c + 1}`;
  }
}

function virarCamada(c) {
  if (!desligadas.delete(c)) desligadas.add(c);
  marcarCamadas();
  if (pedida) perguntar(pedida);
}

// Texto da resposta

function mostrarResposta() {
  $('feita').textContent = conversa.pergunta;
  const feitos = conversa.passos.slice(0, i + 1);
  const textos = pecas.textos(feitos.map((p) => p.escolhida));
  $('resposta').replaceChildren(
    ...feitos.map((p, k) => {
      const texto = p.escolhida === ficha.fim ? ' ■' : textos[k];
      const b = criar('button', {
        type: 'button',
        textContent: k ? texto : texto.trimStart(),
        title: p.escolhida === ficha.fim ? 'Ela escolheu parar. Ver como' : 'Ver como esta peça foi escolhida',
        onclick: () => irPara(k),
      });
      if (k === i) b.className = 'atual';
      b.hidden = k === i;
      return b;
    }),
  );
}

// Narração

function narrar(fase) {
  const passo = passoAtual();
  if (fase === 0)
    return `O texto é quebrado em pedaços, os *tokens*. Aqui são *${passo.n} peças*, contando a pergunta e o que ela já escreveu. Ela não vê letras: cada peça vira um número, e cada número vira uma lista de ${numero(ficha.largura)} valores.`;
  if (fase === 1) {
    const c = camadaNarrada();
    if (desligadas.has(c))
      return `*Camada ${c + 1} de ${ficha.camadas}*: desligada por você. O texto passa direto, sem conta nenhuma.`;
    const olhou = passo.olhares[c]
      .map((v, k) => [v, passo.itens[k]])
      .filter(([v, item]) => !item.marca && v > 0.3)
      .sort((a, b) => b[0] - a[0])
      .slice(0, 2)
      .map(([, item]) => `“${nome(item.id)}”`);
    const [id, p] = passo.palpites[c][0];
    const ultima = c === ficha.camadas - 1;
    const palpite =
      p < 0.05 && !ultima
        ? 'Ainda não tem palpite firme'
        : `${ultima ? 'O palpite final é' : 'Se parasse aqui, escreveria'} *“${nome(id)}”* (${porcento(p)})`;
    return `*Camada ${c + 1} de ${ficha.camadas}*: ${olhou.length ? `olhou mais para ${olhou.join(' e ')}, e ` : ''}seus ${numero(ficha.neuronios)} neurônios fizeram a conta. ${palpite}.`;
  }
  const [id, p] = passo.finalistas[0];
  if (fase === 2) {
    const { ousadia: o } = conversa;
    const efeito =
      o > 1
        ? ' A ousadia alta deixa as de trás mais perto.'
        : o < 1 && o > 0
          ? ' A ousadia abaixo de 1 aumenta a vantagem de quem está na frente.'
          : '';
    return `As *${numero(ficha.pecas)} peças* que ela conhece ganham uma nota: o quanto cada uma combina como próxima. As ${passo.finalistas.length === 1 ? 'outras são descartadas e fica só a primeira' : `${passo.finalistas.length} melhores seguem`}. Na frente: *“${nome(id)}”*, com ${porcento(p)}.${efeito}`;
  }
  if (passo.trocada)
    return `Você escolheu *“${nome(passo.escolhida)}”* no lugar dela. Agora ela continua como se a ideia fosse dela.`;
  if (passo.escolhida === ficha.fim)
    return 'Ficou a peça *“fim da resposta”*. Parar também é uma escolha: é só mais uma das peças que ela conhece.';
  const chance = passo.finalistas.find(([k]) => k === passo.escolhida)[1];
  if (passo.finalistas.length === 1)
    return `Com a ousadia em zero vai sempre a de maior chance. Ela escreve *“${nome(passo.escolhida)}”* e começa tudo de novo.`;
  return `Quem tem mais chance ocupa uma fatia maior da barra, e a agulha para em uma delas. Ficou *“${nome(passo.escolhida)}”*, que tinha ${porcento(chance)}. Ela escreve e *começa tudo de novo* para a próxima.`;
}

// A conta do neurônio mais forte

const decimal = (x, casas) =>
  x.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).replace('-', '−');

/** Quantas multiplicações de peso já foram feitas nesta palavra, até o fim da camada. */
function multiplicacoes(camada) {
  let n = 0;
  for (const [qual, { forma }] of Object.entries(ficha.tensores)) {
    const c = Number.parseInt(qual, 10);
    if (forma.length > 1 && c <= camada && !desligadas.has(c)) n += forma[0] * forma[1];
  }
  return n;
}

let contaFeita = '';
function mostrarConta(fase) {
  const c = camadaAgora();
  const conta = fase === 1 && passoAtual().contas[c];
  const chave = conta ? `${vezDaConversa} ${i} ${c}` : '';
  if (chave === contaFeita) return;
  contaFeita = chave;
  $('conta').hidden = !conta;
  $('palco').classList.toggle('contando', Boolean(conta));
  if (!conta) return;
  const { n, partes, soma, outra, ativacao } = conta;
  const resto = soma - partes.reduce((s, [x, w]) => s + x * w, 0);
  const linha = (texto, valor, classe = '') =>
    criar('tr', { className: classe }, criar('td', {}, ...frase(texto)), criar('td', { textContent: valor }));
  $('conta').replaceChildren(
    criar('h3', { textContent: `A conta do neurônio ${numero(n + 1)}` }),
    criar('p', { className: 'legenda', textContent: 'O mais forte da camada. Entrada × peso:' }),
    criar(
      'table',
      {},
      ...partes.map(([x, w]) => linha(`${decimal(x, 2)} × ${decimal(w, 3)}`, decimal(x * w, 2))),
      linha(`mais ${numero(ficha.largura - partes.length)} contas iguais`, decimal(resto, 2)),
      linha('*Soma*', decimal(soma, 2), 'total'),
      linha('Depois da porta', decimal(soma / (1 + Math.exp(-soma)), 2)),
      linha('× outra soma, com outros pesos', decimal(outra, 2)),
      linha('*Ativação dele*', decimal(ativacao, 2), 'total'),
    ),
    criar(
      'p',
      { className: 'legenda' },
      ...frase(`Nesta palavra, até aqui: *${numero(Math.round(multiplicacoes(c) / 1e6))} milhões* de contas.`),
    ),
  );
}

// Cada quadro

let ultima = 0;
/** Com a rede fora da tela, não gasta bateria desenhando. */
let naTela = true;
let narrado = '';

function atualizarTextos() {
  const fase = faseDe(t);
  const texto = narrar(fase);
  if (texto !== narrado) {
    narrado = texto;
    $('narracao').replaceChildren(...frase(texto));
  }
  for (const [k, li] of [...$('fases').children].entries()) {
    const b = li.firstChild;
    b.toggleAttribute('aria-current', k === fase);
    b.style.setProperty('--feito', dentro(k));
  }
  const passo = passoAtual();
  mostrarConta(fase);
  escrever($('legenda-grade'), legendaDaGrade(fase));
  const c = camadaAgora();
  const f = frente();
  for (const [k, b] of [...$('camadas').children].entries()) {
    const visto = f > k + 0.4;
    const [id, p] = passo.palpites[k][0];
    escrever(b.lastChild, desligadas.has(k) ? 'fora' : visto ? nome(id) : '');
    b.style.setProperty('--forca', visto && !desligadas.has(k) ? p : 0);
    b.classList.toggle('agora', fase === 1 && k === c);
  }
  const olhares = fase === 1 ? passo.olhares[c] : null;
  for (const [k, chip] of chips().entries()) {
    chip.style.setProperty(
      '--luz',
      olhares ? olhares[k] ** 1.5 : fase === 0 && dentro(0) * passo.itens.length > k ? 0.35 : 0,
    );
    chip.style.setProperty('--cor', `rgb(${corDaCamada(c, ficha.camadas).join(' ')})`);
  }
  $('finalistas').style.setProperty('--cheio', Math.min(1, Math.max(0, (dentro(2) - 0.55) / 0.35)));
  $('finalistas').style.opacity = dentro(2) > 0.5 ? 1 : 0.25;
  for (const b of $('finalistas').querySelectorAll('button')) {
    b.lastChild.style.visibility = dentro(2) > 0.55 ? '' : 'hidden';
    b.firstChild.style.visibility = dentro(2) > 0.55 ? '' : 'hidden';
  }
  const s = dentro(3);
  const saiu = s > 0.55;
  for (const b of $('finalistas').querySelectorAll('button'))
    b.classList.toggle('saiu', saiu && Number(b.dataset.id) === passo.escolhida);
  $('alvo').hidden = !saiu;
  $('roleta').style.opacity = s > 0 ? 1 : 0.25;
  const falta = Math.max(0, 1 - s / 0.55);
  const alvo = passo.trocada ? passo.meio : passo.finalistas.length === 1 ? 0.5 : passo.acaso;
  const x = alvo + (parado ? 0 : Math.sin(falta * 13) * 0.45 * falta);
  $('agulha').style.left = `${Math.min(1, Math.max(0, x)) * 100}%`;
  escrever(
    $('sorteio'),
    passo.finalistas.length === 1 ? 'Ousadia zero: vai sempre a primeira.' : 'Cada fatia é uma peça finalista.',
  );
  const atual = $('resposta').lastElementChild;
  if (atual?.hidden === saiu) {
    atual.hidden = !saiu;
    $('resposta').scrollTop = $('resposta').scrollHeight;
  }
}

/** Num aparelho que não dá conta, a rede passa a ser desenhada com menos detalhe. */
const demoras = [];
function aliviar(ms) {
  if (ms > 1000) return;
  demoras.push(ms);
  if (demoras.length < 45) return;
  const meio = demoras.sort((a, b) => a - b)[22];
  demoras.length = 0;
  if (meio > 40 && cerebro.nitidez > 1) {
    cerebro.nitidez = Math.max(1, cerebro.nitidez - 0.5);
    cerebro.medir(cerebro.tela, cerebro.area);
  }
}

function quadro(agora) {
  requestAnimationFrame(quadro);
  if (cerebro && ultima) aliviar(agora - ultima);
  const dt = Math.min(100, agora - ultima);
  ultima = agora;
  const passo = passoAtual();
  if (!passo) {
    cerebro?.desenhar(agora, { frente: 0 });
    return;
  }
  if (tocando) avancar(dt / VELOCIDADES[velocidade].ms);
  if (!passoAtual()) return;
  atualizarTextos();
  pintarGrade(passoAtual());
  const fase = faseDe(t);
  const c = camadaAgora();
  const vivo = passoAtual();
  const atencao =
    fase === 1 && !desligadas.has(c)
      ? vivo.olhares[c]
          .map((forca, k) => ({ forca, camada: c, de: lugares.chips[k] }))
          .filter((a) => a.de && a.forca > 0.12)
          .sort((a, b) => b.forca - a.forca)
          .slice(0, 6)
      : [];
  const saidas =
    fase >= 2 && dentro(2) > 0.55
      ? lugares.fileiras
          .map(({ ate, p, id }) => ({ ate, forca: dentro(3) > 0.55 ? (id === vivo.escolhida ? 1 : 0) : p }))
          .filter((s) => s.forca)
      : [];
  const daConta = fase === 1 && vivo.contas[c] ? c * ficha.neuronios + vivo.contas[c].n : undefined;
  if (naTela) cerebro.desenhar(agora, { frente: frente(), atencao, saidas, escolhido: selecionado ?? daConta });
}

function avancar(quanto) {
  t += quanto;
  if (t < 1) return;
  if (i + 1 < conversa.passos.length) {
    i++;
    t = 0;
    mostrarPasso();
  } else {
    t = 0.9999;
    if (acabou()) tocar(false);
  }
}

const acabou = () => {
  const p = conversa.passos.at(-1);
  return p && (conversa.gravada || p.escolhida === ficha.fim || conversa.passos.length >= MAIS_LONGA);
};

function mostrarPasso() {
  const passo = passoAtual();
  if (!passo) return;
  fecharNeuronio();
  cerebro.acender(passo, tamanhos, conversa.passos[i - 1]);
  mostrarLido();
  mostrarPlacar();
  mostrarResposta();
  medir();
  adiantar();
  $('voltar').disabled = i === 0;
}

/** Guarda onde estão os pedaços de texto e as fileiras do placar, para os fios chegarem neles. */
function medir() {
  const { offsetTop, offsetLeft, offsetWidth } = $('finalistas');
  Object.assign($('conta').style, { top: `${offsetTop}px`, left: `${offsetLeft}px`, width: `${offsetWidth}px` });
  const palco = $('palco').getBoundingClientRect();
  const empilhado = innerWidth <= 1080;
  const caixa = $('lido').getBoundingClientRect();
  lugares = {
    chips: chips().map((e) => {
      const r = e.getBoundingClientRect();
      if (r.bottom < caixa.top + 4 || r.top > caixa.bottom - 4) return null;
      return empilhado
        ? [r.x + r.width / 2 - palco.x, Math.min(r.bottom, caixa.bottom) - palco.y]
        : [r.right - palco.x, r.y + r.height / 2 - palco.y];
    }),
    fileiras: [...$('finalistas').querySelectorAll('button')].map((b) => {
      const r = b.getBoundingClientRect();
      return {
        id: Number(b.dataset.id),
        p: Number(b.style.getPropertyValue('--p')),
        ate: [r.x - palco.x, r.y + r.height / 2 - palco.y],
      };
    }),
  };
}

// Tocar, pausar, pular

function tocar(sim) {
  tocando = sim;
  $('tocar').textContent = sim
    ? 'Pausar'
    : acabou() && i === conversa.passos.length - 1 && t > 0.99
      ? 'Ver de novo'
      : 'Continuar';
}

function irPara(k, quando = 0) {
  i = k;
  t = quando;
  mostrarPasso();
  tocar(false);
}

$('tocar').onclick = () => {
  if (!passoAtual()) return;
  if (!tocando && t > 0.99 && acabou() && i === conversa.passos.length - 1) {
    i = 0;
    t = 0;
    mostrarPasso();
  }
  tocar(!tocando);
};
$('voltar').onclick = () => passoAtual() && irPara(Math.max(0, i - 1));
$('palavra').onclick = () => {
  if (i + 1 < conversa.passos.length) irPara(i + 1);
};
$('etapa').onclick = () => {
  if (!passoAtual()) return;
  const f = faseDe(t);
  if (f === 1 && camadaAgora() < ficha.camadas - 1)
    t = comecoDe(1) + ((camadaAgora() + 1.7) / (ficha.camadas + 0.6)) * (FASES[1].ate - comecoDe(1));
  else if (f < 3)
    t = f === 0 ? comecoDe(1) + (0.7 / (ficha.camadas + 0.6)) * (FASES[1].ate - comecoDe(1)) : FASES[f + 1].ate - 0.001;
  else if (i + 1 < conversa.passos.length) return irPara(i + 1, 0.1);
  tocar(false);
};

function irParaFase(k) {
  if (!passoAtual()) return;
  t = k === 1 ? comecoDe(1) + 0.02 : FASES[k].ate - 0.001;
  tocar(false);
}

$('fases').append(
  ...FASES.map((f, k) =>
    criar(
      'li',
      {},
      criar('button', {
        type: 'button',
        textContent: f.nome,
        title: f.dica,
        onclick: () => irParaFase(k),
      }),
    ),
  ),
);
$('velocidades').append(
  ...VELOCIDADES.map((v, k) =>
    criar(
      'label',
      {},
      criar('input', {
        type: 'radio',
        name: 'velocidade',
        id: `velocidade-${k}`,
        checked: k === velocidade,
        onchange: () => (velocidade = k),
      }),
      v.nome,
    ),
  ),
);

$('ousadia').oninput = () => {
  $('quanta').textContent = Number($('ousadia').value).toLocaleString('pt-BR', { minimumFractionDigits: 1 });
};
$('ousadia').onchange = () => {
  if (conversa.gravada || !ligada) return;
  // O que já foi escrito fica. A palavra de agora é sorteada de novo.
  conversa.ousadia = Number($('ousadia').value);
  refazer(i);
};

// A IA ligada

let trabalhador;
let vez = 0;
const espera = new Map();

function pedir(tipo, dados = {}, levar = []) {
  return new Promise((certo, errado) => {
    espera.set(++vez, { certo, errado });
    trabalhador.postMessage({ vez, tipo, ...dados }, levar);
  });
}

const buscar = async (caminho) => {
  const r = await fetch(new URL(caminho, AQUI));
  if (!r.ok) throw Object.assign(new Error(`${caminho}: ${r.status}`), { negado: true });
  return r;
};

const megas = () => Math.round(ficha.bytes / 1e6);

/** Os pesos ficam guardados no navegador: na próxima aula não precisa baixar de novo. */
const gaveta = {
  abrir: () =>
    new Promise((certo) => {
      try {
        const p = indexedDB.open('por-dentro-da-ia', 1);
        p.onupgradeneeded = () => p.result.createObjectStore('pesos');
        p.onsuccess = () => certo(p.result);
        p.onerror = () => certo(null);
      } catch {
        certo(null);
      }
    }),
  usar: (banco, modo, fazer) =>
    new Promise((certo) => {
      if (!banco) return certo(undefined);
      try {
        const p = fazer(banco.transaction('pesos', modo).objectStore('pesos'));
        p.onsuccess = () => certo(p.result);
        p.onerror = () => certo(undefined);
      } catch {
        certo(undefined);
      }
    }),
};

/** Quem ligou uma versão anterior da IA não precisa carregar os pesos velhos. */
async function largarAntigos(banco) {
  const chaves = (await gaveta.usar(banco, 'readonly', (g) => g.getAllKeys())) ?? [];
  for (const c of chaves)
    if (!c.startsWith(`${ficha.origem} ${ficha.bytes} `)) await gaveta.usar(banco, 'readwrite', (g) => g.delete(c));
}

async function baixarParte(parte, aoChegar) {
  const r = await buscar(`modelo/${parte}`);
  const leitor = r.body.getReader();
  const pedacos = [];
  let n = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    pedacos.push(value);
    n += value.length;
    aoChegar(value.length);
  }
  const tudo = new Uint8Array(n);
  let em = 0;
  for (const p of pedacos) {
    tudo.set(p, em);
    em += p.length;
  }
  return tudo.buffer;
}

/**
 * Quando falta memória, o celular fecha a página sem avisar. Esta marca fica no navegador enquanto a IA está ligada
 * e a página à vista, e sai quando a pessoa fecha ou troca de aba. Se sobrou, a página caiu.
 */
const MARCA = 'ia-ligada';
function marcarRisco() {
  try {
    if (ligando && !document.hidden) localStorage.setItem(MARCA, '1');
    else localStorage.removeItem(MARCA);
  } catch {
    // Sem lugar para guardar, fica só sem o aviso.
  }
}
const caiu = (() => {
  try {
    return localStorage.getItem(MARCA) === '1';
  } catch {
    return false;
  }
})();
addEventListener('visibilitychange', marcarRisco);
addEventListener('pagehide', () => {
  try {
    localStorage.removeItem(MARCA);
  } catch {
    // Nada a tirar.
  }
});

/** O que dizer antes de a pessoa ligar a IA. */
const convite = () => {
  if (caiu)
    return 'Da última vez a página fechou sozinha com a IA ligada: deve faltar memória neste aparelho. As respostas gravadas funcionam normalmente.';
  if (navigator.deviceMemory <= 2)
    return `Este aparelho tem pouca memória e pode não aguentar a IA ligada (${megas()} MB). As respostas gravadas funcionam normalmente.`;
  return `Você está vendo uma resposta gravada desta IA. Para fazer a sua pergunta, ela baixa ${megas()} MB, uma vez só.`;
};

function ligar() {
  ligando ??= ligarMesmo().catch((e) => {
    ligando = null;
    marcarRisco();
    trabalhador?.terminate();
    console.error(e);
    avisar(
      e.negado
        ? 'Este link não entrega os pesos da IA. Aqui dá para ver só as três respostas gravadas.'
        : e.message === SEM_MEMORIA
          ? 'Falta memória livre neste aparelho para ligar a IA. Feche outros programas e tente de novo, ou veja as respostas gravadas.'
          : 'Não consegui ligar a IA. Confira a internet e tente de novo.',
      true,
    );
    mostrarLigada();
    throw e;
  });
  mostrarLigada();
  marcarRisco();
  return ligando;
}

async function ligarMesmo() {
  trabalhador = new Worker(new URL('trabalhador.js', AQUI), { type: 'module' });
  trabalhador.onmessage = ({ data }) => {
    const e = espera.get(data.vez);
    espera.delete(data.vez);
    if (data.erro) e.errado(new Error(data.erro));
    else e.certo(data.certo);
  };
  const quebrou = new Promise((_, errado) => {
    trabalhador.onerror = (e) => errado(new Error(e.message || 'o trabalhador não abriu'));
  });
  const vir = async () => {
    const total = megas();
    let chegou = 0;
    const contar = (n) => {
      chegou += n;
      avisar(`Baixando a IA: ${Math.round(chegou / 1e6)} de ${total} MB`);
    };
    contar(0);
    const { rapido } = await pedir('abrir', { ficha, pecas: pecas.origem, neuronios: pecas.neuronios });
    const banco = await gaveta.abrir();
    await largarAntigos(banco);
    let em = 0;
    for (const parte of ficha.partes) {
      const chave = `${ficha.origem} ${ficha.bytes} ${parte}`;
      let pedaco = await gaveta.usar(banco, 'readonly', (g) => g.get(chave));
      if (pedaco) contar(pedaco.byteLength);
      else {
        pedaco = await baixarParte(parte, contar);
        await gaveta.usar(banco, 'readwrite', (g) => g.put(pedaco, chave));
      }
      const n = pedaco.byteLength;
      await pedir('receber', { pedaco, em }, [pedaco]);
      em += n;
    }
    if (em !== ficha.bytes) throw new Error(`vieram ${em} bytes de ${ficha.bytes}`);
    await pedir('pronta');
    return rapido;
  };
  const rapido = await Promise.race([vir(), quebrou]);
  ligada = true;
  mostrarLigada();
  marcarCamadas();
  avisar(`IA ligada, calculando no seu aparelho.${rapido ? '' : ' Este navegador só tem o modo lento.'}`);
}

function mostrarLigada() {
  const b = $('perguntar');
  b.disabled = Boolean(ligando) && !ligada;
  b.textContent = ligada ? 'Perguntar' : b.disabled ? 'Ligando…' : 'Ligar a IA e perguntar';
  $('ousadia').disabled = !ligada;
  $('ousadia').title = ligada ? '' : 'Ligue a IA para mudar a ousadia';
  $('aviso-testes').textContent = ligada
    ? 'A IA está ligada. Cada teste roda lá em cima.'
    : `O primeiro usa uma resposta gravada. Os outros pedem a IA ligada, que baixa ${megas()} MB uma vez só.`;
  for (const b of $('testes').querySelectorAll('button'))
    if (b.dataset.viva) b.textContent = ligada ? 'Fazer' : 'Ligar e fazer';
}

/** A partir de quantos milissegundos por palavra vale avisar que o aparelho é lento. */
const DEVAGAR = 1500;

/** Mantém o próximo passo pronto, para a animação não esperar pela conta. */
async function adiantar() {
  if (conversa.gravada || pedindo || acabou() || conversa.passos.length > i + 1) return;
  const esta = vezDaConversa;
  pedindo = true;
  try {
    const passo = await pedir('pensar', {
      ids: idsAte(conversa.passos.length),
      escritas: conversa.passos.length,
      ousadia: conversa.ousadia,
      desligadas: [...desligadas],
    });
    // Se a pessoa mudou algo no meio da conta, este resultado já não serve: pede de novo.
    if (esta === vezDaConversa) {
      passo.acaso = Math.random();
      passo.escolhida = sortear(passo.finalistas, passo.acaso);
      conversa.passos.push(passo);
      if (conversa.passos.length === i + 1) mostrarPasso();
      if (passo.ms > DEVAGAR && conversa.passos.length === 2)
        avisar(`IA ligada. Este aparelho leva cerca de ${numero(passo.ms / 1000)} segundos por palavra.`);
    }
  } catch (e) {
    console.error(e);
    avisar('A conta falhou no meio. Pergunte de novo.', true);
    return;
  } finally {
    pedindo = false;
  }
  adiantar();
}

function refazer(desde) {
  vezDaConversa++;
  conversa.passos.length = desde;
  i = desde;
  t = 0;
  if (i > 0) {
    // Enquanto a conta não chega, fica na tela o fim da palavra de antes.
    i--;
    t = 0.9999;
    mostrarPasso();
  } else adiantar();
  tocar(true);
}

/** A pessoa escolhe outra peça no lugar da sorteada, e a IA segue dali. */
function trocar(id) {
  const passo = passoAtual();
  vezDaConversa++;
  conversa.passos.length = i + 1;
  let soma = 0;
  for (const [k, p] of passo.finalistas) {
    if (k === id) passo.meio = soma + p / 2;
    soma += p;
  }
  Object.assign(passo, { escolhida: id, trocada: true });
  t = comecoDe(3);
  mostrarPasso();
  tocar(true);
}

async function perguntar(texto) {
  const pergunta = texto.trim();
  if (!pergunta) return $('pergunta').focus();
  pedida = pergunta;
  if (!ligada) {
    try {
      await ligar();
    } catch {
      return;
    }
  }
  const esta = ++vezDaConversa;
  const base = await pedir('cortar', { pergunta });
  if (esta !== vezDaConversa) return;
  conversa = { pergunta, base, passos: [], gravada: false, ousadia: Number($('ousadia').value) };
  i = 0;
  t = 0;
  gradeFeita = '';
  $('feita').textContent = pergunta;
  $('resposta').replaceChildren();
  avisar('IA ligada, calculando no seu aparelho.');
  tocar(true);
  adiantar();
}

async function verGravacao({ nome: qual, pergunta }) {
  if (ligada) {
    $('pergunta').value = pergunta;
    return perguntar(pergunta);
  }
  const esta = ++vezDaConversa;
  let g;
  try {
    g = await (await buscar(`gravacoes/${qual}.json`)).json();
  } catch (e) {
    console.error(e);
    return avisar('Não consegui abrir esta gravação. Tente de novo.', true);
  }
  if (esta !== vezDaConversa) return;
  pedida = g.pergunta;
  conversa = { pergunta: g.pergunta, base: g.ids, passos: g.passos.map(abrirPasso), gravada: true, ousadia: g.ousadia };
  i = 0;
  t = 0;
  gradeFeita = '';
  $('ousadia').value = g.ousadia;
  $('ousadia').oninput();
  mostrarPasso();
  tocar(true);
  if (!ligando) avisar(convite());
}

$('formulario').onsubmit = (e) => {
  e.preventDefault();
  perguntar($('pergunta').value);
};

// O neurônio de perto

function fecharNeuronio() {
  selecionado = undefined;
  $('neuronio').hidden = true;
}

let empurra;
/** As peças que cada neurônio mais ajuda e mais atrapalha: 4 e 4. Só baixa quando alguém abre um neurônio. */
const buscarEmpurra = () => {
  empurra ??= buscar('modelo/empurra.bin')
    .then((r) => r.arrayBuffer())
    .then((b) => new Uint16Array(b))
    .catch((e) => {
      empurra = undefined;
      throw e;
    });
  return empurra;
};

async function abrirNeuronio(k) {
  selecionado = k;
  let todas;
  try {
    todas = await buscarEmpurra();
  } catch (e) {
    console.error(e);
    selecionado = undefined;
    return avisar('Não consegui abrir este neurônio. Confira a internet e tente de novo.', true);
  }
  if (selecionado !== k) return;
  const camada = Math.floor(k / ficha.neuronios);
  const n = k % ficha.neuronios;
  const passo = passoAtual();
  const por = passo.onde.length / ficha.camadas;
  const em = passo.onde.subarray(camada * por, (camada + 1) * por).indexOf(n);
  const forca = passo.quanto[camada * por + em];
  const lista = [...todas.subarray(k * 8, k * 8 + 8)].map((id) => `“${nome(id)}”`);
  const [cima, baixo] = forca >= 0 ? [lista.slice(0, 4), lista.slice(4)] : [lista.slice(4), lista.slice(0, 4)];
  const caixa = $('neuronio');
  caixa.replaceChildren(
    criar('h3', { textContent: `Neurônio ${numero(n + 1)} da camada ${camada + 1}` }),
    criar('p', {}, ...frase(`Ativação agora: *${numero(forca, 2)}*. É o ${em + 1}º mais forte da camada.`)),
    criar('p', {}, ...frase(`Aumenta a nota de *${cima.join(', ')}*.`)),
    criar('p', { textContent: `Diminui a de ${baixo.join(', ')}.` }),
    criar('button', { type: 'button', textContent: '✕', ariaLabel: 'Fechar', onclick: fecharNeuronio }),
  );
  caixa.hidden = false;
  if (!ligada) return;
  const pesos = await pedir('neuronio', { camada, n });
  if (selecionado !== k) return;
  const tela = criar('canvas', { width: 128, height: 8 });
  const p = tela.getContext('2d');
  const img = p.createImageData(128, 8);
  const maior = pesos.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
  for (const [j, w] of pesos.entries()) {
    const f = Math.abs(w) / maior;
    const cor = w > 0 ? [33, 189, 242] : [150, 80, 255];
    for (let q = 0; q < 3; q++) img.data[j * 4 + q] = 20 + (cor[q] - 20) * f;
    img.data[j * 4 + 3] = 255;
  }
  p.putImageData(img, 0, 0);
  caixa.append(
    tela,
    criar('p', {
      className: 'legenda',
      textContent: `Os ${numero(ficha.largura)} pesos de saída dele. Azul soma, roxo subtrai, escuro quase não conta.`,
    }),
  );
}

{
  const vao = $('vao');
  /** Os dedos na tela, ou o mouse. Dois ao mesmo tempo aproximam. */
  const dedos = new Map();
  let andou = false;
  const noPalco = (x, y) => {
    const palco = $('palco').getBoundingClientRect();
    return [x - palco.x, y - palco.y];
  };
  const mostrarZoom = () => {
    const perto = cerebro.zoom > 1;
    vao.classList.toggle('perto', perto);
    if (!perto && document.activeElement?.matches('#longe, #inteira')) $('perto').focus();
    $('longe').disabled = $('inteira').disabled = !perto;
  };
  const aproximar = (vezes, ...onde) => {
    cerebro?.aproximar(vezes, ...onde);
    mostrarZoom();
  };
  $('perto').onclick = () => aproximar(1.6);
  $('longe').onclick = () => aproximar(1 / 1.6);
  $('inteira').onclick = () => aproximar(0);

  vao.addEventListener(
    'wheel',
    (e) => {
      // A roda sozinha continua rolando a página. A pinça do touchpad chega aqui como Ctrl com a roda.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      aproximar(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 90), ...noPalco(e.clientX, e.clientY));
    },
    { passive: false },
  );
  vao.ondblclick = (e) => {
    fecharNeuronio();
    aproximar(2, ...noPalco(e.clientX, e.clientY));
  };

  vao.onpointerdown = (e) => {
    if (!dedos.size) andou = false;
    dedos.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    vao.setPointerCapture(e.pointerId);
  };
  const abertura = () => {
    const [a, b] = [...dedos.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  vao.onpointermove = (e) => {
    const dedo = dedos.get(e.pointerId);
    if (!dedo || !cerebro) return;
    const antes = dedos.size === 2 && abertura();
    const dx = e.clientX - dedo.x;
    const dy = e.clientY - dedo.y;
    Object.assign(dedo, { x: e.clientX, y: e.clientY });
    if (antes) {
      const agora = abertura();
      andou = true;
      cerebro.arrastar(agora.x - antes.x, agora.y - antes.y);
      return aproximar(agora.d / antes.d, ...noPalco(agora.x, agora.y));
    }
    if (Math.hypot(e.clientX - dedo.x0, e.clientY - dedo.y0) > 6) andou = true;
    if (!andou) return;
    if (cerebro.zoom > 1) cerebro.arrastar(dx, dy);
    else cerebro.giro = [cerebro.giro[0] + dx / 220, Math.max(-1, Math.min(1, cerebro.giro[1] + dy / 260))];
  };
  vao.onpointerup = (e) => {
    dedos.delete(e.pointerId);
    if (andou || dedos.size || !passoAtual()) return;
    const k = cerebro.achar(...noPalco(e.clientX, e.clientY));
    if (k < 0) return fecharNeuronio();
    tocar(false);
    abrirNeuronio(k);
  };
  vao.onpointercancel = (e) => dedos.delete(e.pointerId);
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') fecharNeuronio();
});

// Os testes da aula

const comOusadia = (v) => {
  $('ousadia').value = v;
  $('ousadia').oninput();
};
/** Prepara um teste: a ousadia, as camadas de fora (contando de 1) e a pergunta. */
const testar = (pergunta, ousadia, ...semCamadas) => {
  desligadas.clear();
  for (const c of semCamadas) desligadas.add(c - 1);
  comOusadia(ousadia);
  $('pergunta').value = pergunta;
  return perguntar(pergunta).then(marcarCamadas);
};
const TESTES = [
  {
    nome: 'Ela erra sem saber que errou',
    veja: 'Pergunte o que pesa mais, 1 kg de ferro ou 1 kg de algodão. Ela responde ferro, com a mesma firmeza de quando acerta. A porcentagem mede o que costuma vir depois no texto, não o que é verdade.',
    fazer: () => verGravacao(EXEMPLOS[2]),
  },
  {
    nome: 'Sem ousadia, sempre a mesma resposta',
    veja: 'Com a ousadia em zero ela pega sempre a primeira do placar. Repita a pergunta: sai igual, palavra por palavra.',
    viva: () => testar('Por que o céu é azul?', 0),
  },
  {
    nome: 'Com ousadia demais, ela viaja',
    veja: 'Em 1,5 as fatias da barra ficam parecidas, e palavras improváveis começam a sair. Uma escolha estranha puxa a próxima.',
    viva: () => testar('Por que o céu é azul?', 1.5),
  },
  {
    nome: 'Tire a primeira camada e ela desaprende a falar',
    veja: 'Saem pedaços sem sentido. Depois tire só a última: a frase continua de pé. O começo organiza o texto para todas as outras camadas.',
    viva: () => testar('Por que o céu é azul?', 0.2, 1),
  },
  {
    nome: 'Troque uma palavra e mude o futuro',
    veja: 'Pause e clique em outra finalista do placar. Ela segue dali como se tivesse escolhido, porque só enxerga o texto, e não quem escreveu.',
    viva: () => testar('O que é a fotossíntese?', 0.2),
  },
];
$('testes').append(
  ...TESTES.map(({ nome: titulo, veja, fazer, viva }) => {
    const b = criar('button', {
      type: 'button',
      textContent: 'Fazer',
      onclick: () => {
        $('palco').scrollIntoView({ behavior: parado ? 'auto' : 'smooth' });
        (fazer ?? viva)();
      },
    });
    if (viva) b.dataset.viva = '1';
    return criar('li', {}, criar('b', { textContent: titulo }), criar('p', { textContent: veja }), b);
  }),
);
$('exemplos').append(
  ...EXEMPLOS.map((e) => criar('button', { type: 'button', textContent: e.pergunta, onclick: () => verGravacao(e) })),
);
$('tamanhos').append(
  ...TAMANHOS.map(([qual, quantos, n]) =>
    criar(
      'div',
      {},
      criar('span', {}, qual, criar('small', { textContent: quantos })),
      criar('i', { estilo: { width: `${(n / 405) * 100}%` } }),
    ),
  ),
);

// Abrir

try {
  const [f, p, n] = await Promise.all([
    buscar('modelo/ficha.json').then((r) => r.json()),
    buscar('modelo/pecas.json').then((r) => r.json()),
    buscar('modelo/neuronios.json').then((r) => r.json()),
  ]);
  ficha = f;
  pecas = new Pecas(p);
  pecas.origem = p;
  pecas.neuronios = n;
  tamanhos = Float32Array.from(n.tamanhos);
  cerebro = new Cerebro($('pontos'), $('fios'), { ...f, parado });
  montarCamadas();
  const arrumar = () => {
    const palco = $('palco').getBoundingClientRect();
    const v = $('vao').getBoundingClientRect();
    cerebro.medir(
      { width: palco.width, height: palco.height },
      { x: v.x - palco.x, y: v.y - palco.y, width: v.width, height: v.height },
    );
    medir();
  };
  const vigia = new ResizeObserver(arrumar);
  new IntersectionObserver(([e]) => {
    naTela = e.isIntersecting;
  }).observe($('palco'));
  vigia.observe($('palco'));
  vigia.observe($('vao'));
  $('lido').addEventListener('scroll', medir, { passive: true });
  // Antes daqui um clique não teria o que fazer.
  for (const e of document.querySelectorAll('[inert]')) e.inert = false;
  mostrarLigada();
  requestAnimationFrame(quadro);
  await verGravacao(EXEMPLOS[0]);
} catch (e) {
  console.error(e);
  avisar('A página não abriu por completo. Recarregue para tentar de novo.', true);
}
