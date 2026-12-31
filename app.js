import { Cerebro, corDaCamada } from './cerebro.js';
import { INSTRUCAO, Pecas, SEM_MEMORIA, sortear } from './ia.js';
import { abrirPasso } from './trilha.js';

const $ = (id) => document.getElementById(id);
const AQUI = new URL('.', import.meta.url);
const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;

const FASES = [
  { nome: 'Ler', ate: 0.08, dica: 'Quebra o texto em peças (tokens) e troca cada uma por números' },
  { nome: 'Pensar', ate: 0.74, dica: 'Passa os números pelas camadas de neurônios. Não consulta internet nem arquivo' },
  { nome: 'Pontuar', ate: 0.85, dica: 'Dá uma nota para cada peça que ela conhece: o quanto combina como próxima' },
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
/** Nome, parâmetros e camadas por extenso, parâmetros em bilhões, e se o número é estimativa. */
const TAMANHOS = [
  ['Esta aqui', '490 milhões de parâmetros', '28 camadas', 0.49],
  ['GPT-2, de 2019', '1,5 bilhão de parâmetros', '48 camadas', 1.5],
  ['GPT-3, de 2020', '175 bilhões de parâmetros', '96 camadas', 175],
  ['Llama 3.1, de 2024', '405 bilhões de parâmetros', '126 camadas', 405],
  ['Kimi K3, de 2026', '2,8 trilhões de parâmetros', '93 camadas', 2800],
  ['Claude Opus', 'cerca de 2,5 trilhões', 'umas 100 camadas', 2500, true],
  ['Claude Fable', 'cerca de 5 trilhões', 'umas 100 camadas', 5000, true],
];
const MAIOR = 5000;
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
/** O que da IA está guardado no navegador: tudo, ou só um pedaço de um download interrompido. */
let guardada = { tudo: false, algo: false };
let vezDaConversa = 0;
let pedindo = false;
/** A última pergunta feita, mesmo que a tela ainda mostre a anterior. */
let pedida = '';
const desligadas = new Set();
let selecionado;
let lugares = { chips: [], fileiras: [], barra: [0, 0, 0] };

// Textos

/** Sempre com duas casas, para a soma da lista fechar 100%. */
const centesimos = (p) => Math.round(p * 1e4) / 100;
const emPorcento = (x) => `${x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const porcento = (p) => {
  const x = centesimos(p);
  if (x <= 0) return 'menos de 0,01%';
  if (x >= 100) return 'mais de 99,99%';
  return emPorcento(x);
};
/** Quanto somam as peças que não aparecem na lista. */
function somaDasOutras(ps) {
  const sobra = 1 - ps.reduce((s, p) => s + p, 0);
  const fecha = centesimos(1) - ps.reduce((s, p) => s + centesimos(p), 0);
  // Com todos os números à vista, o que falta para 100 é exatamente o resto.
  return fecha > 0.004 && ps.every((p) => centesimos(p) && centesimos(p) < 100) ? emPorcento(fecha) : porcento(sobra);
}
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
/** Com reticências quando a peça gruda na palavra de antes. `k` é a posição dela na resposta. */
const nomeSolto = (id, k = i) =>
  /^[\p{L}\p{N}]/u.test(pecas.texto(id)) && k > 0 && id !== ficha.fim ? `…${nome(id)}` : nome(id);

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
/** A camada que está na tela. A frase, o botão, a lista e as fatias usam esta mesma. No Rápido, vai de quatro em quatro. */
const camadaAgora = () => {
  const c = Math.min(ficha.camadas - 1, Math.floor(dentro(1) * (ficha.camadas + 0.6)));
  return tocando && velocidade === 2 && c < ficha.camadas - 1 ? c - (c % 4) : c;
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

// O alvo

/** A palavra que o lado direito mostra: a de antes, enquanto as 28 camadas trabalham, e a nova quando elas acabam. */
const mostrada = () => (faseDe(t) >= 2 ? i : i - 1);
/** A peça já foi escolhida? */
const saiuA = (k) => k >= 0 && (k < i || dentro(3) > SAIU);

const pincelGrade = $('grade').getContext('2d');
let gradeFeita = '';
/** Do centro à borda, a chance cai seis casas: de 100% a 0,0001%. */
const CASAS = 6;
const distancia = (p) => Math.sqrt(Math.max(0, -Math.log10(p)) / CASAS);
const ANEIS = [0.1, 0.01, 0.001, 0.0001];
const chanceDa = (passo, k) =>
  k < passo.chances.length ? passo.chances[k][1] : passo.chances[0][1] * Math.exp(passo.placar[k] - passo.placar[0]);

/** Onde cada peça fica no alvo, entre -1 e 1. A distância é a chance. O lado não quer dizer nada. */
function lugaresNoAlvo(passo) {
  passo.noAlvo ??= [...passo.placarIds]
    .map((id, k) => {
      const p = chanceDa(passo, k);
      const lado = ((id * 30377) % 49157) * 0.7;
      return { id, k, p, x: Math.cos(lado) * distancia(p), y: Math.sin(lado) * distancia(p) };
    })
    .filter(({ p }) => distancia(p) <= 1);
  return passo.noAlvo;
}

/** Escreve o nome ao lado do ponto, se couber sem cobrir outro nome. */
function etiqueta(p, texto, x, y, w, h, usados, cor) {
  const largura = p.measureText(texto).width + 10;
  const cabe = (a, b) =>
    a >= 2 &&
    b >= 2 &&
    a + largura <= w - 2 &&
    b + 18 <= h - 2 &&
    usados.every(([c, d, l]) => a + largura < c || a > c + l || b + 18 < d || b > d + 18);
  const lugar = [
    [x + 9, y - 9],
    [x - 9 - largura, y - 9],
    [x - largura / 2, y - 28],
    [x - largura / 2, y + 10],
  ].find(([a, b]) => cabe(a, b));
  if (!lugar) return;
  usados.push([...lugar, largura]);
  p.fillStyle = 'rgb(8 10 20 / 0.82)';
  p.beginPath();
  p.roundRect(...lugar, largura, 18, 4);
  p.fill();
  p.fillStyle = cor;
  p.fillText(texto, lugar[0] + 5, lugar[1] + 9.5);
}

const meioDoAlvo = (w, h) => ({ cx: w / 2, cy: h / 2, rx: w / 2 - 5, ry: h / 2 - 5 });

function pintarGrade() {
  const w = $('grade').clientWidth;
  const h = $('grade').clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const k = mostrada();
  const passo = conversa.passos[k];
  // As peças entram pela borda e param na distância delas.
  const chegou = !passo ? 0 : k < i || parado ? 1 : Math.min(1, dentro(2) / 0.8);
  const saiu = saiuA(k);
  const chave = [vezDaConversa, k, passo?.escolhida, chegou.toFixed(2), saiu, w, h, dpr].join();
  if (chave === gradeFeita || !w || !h) return;
  gradeFeita = chave;
  const p = pincelGrade;
  $('grade').width = Math.round(w * dpr);
  $('grade').height = Math.round(h * dpr);
  p.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { cx, cy, rx, ry } = meioDoAlvo(w, h);
  const roda = (r) => {
    p.beginPath();
    p.ellipse(cx, cy, rx * r, ry * r, 0, 0, 7);
  };
  for (const [n, r] of [1, ...ANEIS.map(distancia).reverse()].entries()) {
    roda(r);
    p.fillStyle = ['#15122f', '#1b1840', '#221e52', '#2a2567', '#352c80'][n];
    p.fill();
    p.strokeStyle = 'rgb(179 183 214 / 0.28)';
    p.lineWidth = 1;
    p.stroke();
  }
  p.textBaseline = 'middle';
  p.textAlign = 'center';
  p.font = '11px B612, Verdana, sans-serif';
  p.fillStyle = '#b3b7d6';
  for (const c of ANEIS.slice(0, 2)) p.fillText(`${numero(c * 100)}%`, cx, cy + ry * distancia(c) - 7);
  p.textAlign = 'left';
  if (!passo) return;

  const vem = 1 - (1 - chegou) ** 3;
  const lugares = lugaresNoAlvo(passo);
  const onde = ({ x, y }) => {
    const r = Math.hypot(x, y) || 1e-6;
    const longe = (r + (1.1 - r) * (1 - vem)) / r;
    return [cx + x * rx * longe, cy + y * ry * longe];
  };
  // Da menor chance para a maior, para as fortes ficarem por cima.
  for (let n = lugares.length - 1; n >= 0; n--) {
    const peca = lugares[n];
    const perto = 1 - distancia(peca.p);
    const [x, y] = onde(peca);
    p.globalAlpha = 0.35 + 0.65 * perto;
    p.fillStyle = peca.k < FILEIRAS ? CORES_CLARAS[peca.k] : '#8f9bff';
    p.beginPath();
    p.arc(x, y, peca.k < FILEIRAS ? 4 + 4 * perto : 0.9 + 2.2 * perto, 0, 7);
    p.fill();
  }
  p.globalAlpha = 1;
  if (chegou < 1) return;
  p.font = '12px B612, Verdana, sans-serif';
  const usados = [];
  const daLista = naLista(passo, saiu).map(([id]) => lugares.find((a) => a.id === id));
  const escolhida = saiu && daLista.find((a) => a?.id === passo.escolhida);
  if (escolhida) {
    const [x, y] = onde(escolhida);
    p.strokeStyle = '#f2f3fb';
    p.lineWidth = 2;
    p.beginPath();
    p.arc(x, y, 11, 0, 7);
    p.stroke();
    etiqueta(p, nomeSolto(escolhida.id, k).slice(0, 16), x, y, w, h, usados, '#7fdcff');
  }
  for (const a of daLista)
    if (a && a !== escolhida) etiqueta(p, nomeSolto(a.id, k).slice(0, 16), ...onde(a), w, h, usados, '#f2f3fb');
}

/** A peça debaixo do dedo ou do mouse no alvo. */
let apontada;

function legendaDaGrade() {
  if (mostrada() < 0) return 'As peças chegam depois da camada 28.';
  if (apontada) return `“${nome(apontada.id)}”: ${apontada.k + 1}ª, ${porcento(apontada.p)}`;
  return 'Mais perto do centro, mais chance.';
}

$('grade').onpointermove = $('grade').onpointerdown = (e) => {
  const passo = conversa.passos[mostrada()];
  if (!passo) return;
  const r = $('grade').getBoundingClientRect();
  const { cx, cy, rx, ry } = meioDoAlvo(r.width, r.height);
  apontada = undefined;
  let menor = 10;
  for (const a of lugaresNoAlvo(passo)) {
    const d = Math.hypot(cx + a.x * rx - (e.clientX - r.x), cy + a.y * ry - (e.clientY - r.y));
    if (d < menor) [menor, apontada] = [d, a];
  }
};
$('grade').onpointerleave = () => {
  apontada = undefined;
};

// As camadas

function montarCamadas() {
  $('camadas').replaceChildren(
    ...Array.from({ length: ficha.camadas }, (_, c) =>
      criar(
        'button',
        { type: 'button', onclick: () => virarCamada(c), estilo: { '--cor': corDaCamada(c, ficha.camadas).join(' ') } },
        criar('b', { textContent: c + 1 }),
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

/** Uma linha só em cima da rede. A explicação de cada etapa fica mais abaixo na página. */
function narrar(fase) {
  const passo = passoAtual();
  if (fase === 0) return `*${passo.n} peças* viram números.`;
  if (fase === 1) {
    const c = camadaAgora();
    return `*Camada ${c + 1} de ${ficha.camadas}*${desligadas.has(c) ? ': desligada' : ''}`;
  }
  if (fase === 2) return `Nota para as *${numero(ficha.pecas)} peças*.`;
  if (passo.trocada) return `Você escolheu *“${nome(passo.escolhida)}”*.`;
  if (dentro(3) <= SAIU) return 'Escolhendo…';
  if (passo.escolhida === ficha.fim) return '*Fim da resposta.*';
  return `Escolhida: *“${nome(passo.escolhida)}”*, ${porcento(fatiaDa(passo.chances, passo.escolhida)[1])}`;
}

// A lista e a barra, ao vivo

/** A cor de cada lugar na lista, a mesma da fatia dele na barra e do ponto dele no alvo. */
const CORES = ['#1572a3', '#7b2fff', '#0e7c6b', '#a63d63', '#8a6212', '#4455c4'];
const CORES_CLARAS = ['#4cc4f5', '#b48cff', '#35c9b0', '#f07aa2', '#e0a93a', '#8c9bff'];
/** Em que ponto da etapa "Escolher" a peça sai. */
const SAIU = 0.55;
let listaFeita = '';

/** As peças com mais chance. A escolhida que ficou mais para trás entra na última fileira. */
function naLista(passo, saiu) {
  const lista = passo.chances.slice(0, FILEIRAS);
  if (saiu && !lista.some(([id]) => id === passo.escolhida))
    lista[FILEIRAS - 1] = passo.chances.find(([id]) => id === passo.escolhida);
  return lista;
}

/** A lista fica parada enquanto as camadas trabalham, para dar para ler. Só muda quando a conta termina. */
function mostrarLista() {
  const k = mostrada();
  const passo = conversa.passos[k];
  const saiu = saiuA(k);
  for (const b of $('finalistas').querySelectorAll('button'))
    b.classList.toggle('saiu', saiu && Number(b.dataset.id) === passo.escolhida);
  escrever(
    $('qual-lista'),
    !passo
      ? 'Esperando a camada 28'
      : saiu
        ? `${k < i ? 'Última escolhida' : 'Escolhida'}: “${nome(passo.escolhida)}”`
        : 'Chance de ser a próxima',
  );
  const lista = passo ? naLista(passo, saiu) : [];
  const chave = [vezDaConversa, k, lista.map(([id]) => id), ligada, conversa.gravada].join();
  if (chave === listaFeita) return;
  listaFeita = chave;

  const podeTrocar = ligada && !conversa.gravada;
  $('finalistas').replaceChildren(
    ...Array.from({ length: FILEIRAS }, (_, n) => {
      const [id, p] = lista[n] ?? [];
      const tem = id !== undefined;
      const b = criar(
        'button',
        {
          type: 'button',
          disabled: !podeTrocar || !tem,
          title: podeTrocar && tem ? `Escrever “${nome(id)}” e continuar daqui` : '',
          estilo: { '--p': p ?? 0, '--cor': CORES[n] },
          onclick: () => trocar(id, k),
        },
        criar('span', { textContent: tem ? nomeSolto(id, k) : '' }),
        criar('span', { textContent: tem ? porcento(p) : '' }),
      );
      if (tem) b.dataset.id = id;
      if (saiu && id === passo.escolhida) b.className = 'saiu';
      return criar('li', {}, b);
    }),
  );

  const todas = passo?.chances ?? [];
  const fatias = todas.map(([id, p], n) =>
    criar('i', {
      textContent: p > 0.14 ? nomeSolto(id, k) : '',
      title: `${nome(id)}: ${porcento(p)}`,
      estilo: { width: `${p * 100}%`, '--cor': CORES[n % CORES.length] },
    }),
  );
  $('fatias').replaceChildren(...fatias);
  escrever(
    $('sorteio'),
    passo
      ? `As outras ${numero(ficha.pecas - FILEIRAS)} peças: ${somaDasOutras(lista.map(([, p]) => p))}`
      : 'Cada fatia é uma peça.',
  );
  medir();
}

/** De onde a onde vai a fatia de uma peça, entre 0 e 1. */
function fatiaDa(lista, id) {
  let soma = 0;
  for (const [k, p] of lista) {
    if (k === id) return [soma, p];
    soma += p;
  }
  return [0, 0];
}

/** Onde a agulha está agora, de 0 a 1, e a peça da fatia debaixo dela. */
function agulha() {
  const k = mostrada();
  const passo = conversa.passos[k];
  // O sorteio usa as chances depois da ousadia. Na barra, a agulha para no mesmo ponto da mesma fatia.
  const [de, largura] = fatiaDa(passo.finalistas, passo.escolhida);
  const [comeco, tamanho] = fatiaDa(passo.chances, passo.escolhida);
  const ponto = passo.trocada || passo.finalistas.length === 1 || !largura ? 0.5 : (passo.acaso - de) / largura;
  const falta = k < i ? 0 : Math.max(0, 1 - dentro(3) / SAIU);
  const alvo = comeco + tamanho * Math.min(1, Math.max(0, ponto));
  const x = Math.min(1, Math.max(0, alvo + (parado ? 0 : Math.sin(falta * 13) * 0.45 * falta)));
  if (!falta) return [x, passo.escolhida];
  let soma = 0;
  const embaixo = passo.chances.find(([, p]) => {
    soma += p;
    return x < soma;
  });
  return [x, embaixo?.[0]];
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
  escrever($('legenda-grade'), legendaDaGrade());
  const c = camadaAgora();
  for (const [k, b] of [...$('camadas').children].entries()) {
    const visto = fase > 1 || (fase === 1 && k <= c);
    const [id, p] = passo.palpites[k][0];
    escrever(b.lastChild, desligadas.has(k) ? 'fora' : visto ? (id === ficha.fim ? 'fim' : nomeSolto(id)) : k + 1);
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
  mostrarLista();
  const saiu = dentro(3) > SAIU;
  $('agulha').hidden = mostrada() < 0 || fase === 2;
  if (!$('agulha').hidden) $('agulha').style.left = `${agulha()[0] * 100}%`;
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
  pintarGrade();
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
  let saidas = [];
  let raio;
  if (fase === 2) saidas = lugares.fileiras;
  if (fase === 3) {
    // O raio procura junto com a agulha e para na vencedora.
    const [x, id] = agulha();
    const ate = lugares.fileiras.find((f) => f.id === id)?.ate ?? [
      lugares.barra[0] + x * lugares.barra[2],
      lugares.barra[1],
    ];
    raio = { ate, caiu: dentro(3) > SAIU, semente: parado ? 1 : Math.floor(agora / 110) };
  }
  if (naTela) cerebro.desenhar(agora, { frente: frente(), atencao, saidas, raio, escolhido: selecionado });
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
  listaFeita = '';
  apontada = undefined;
  mostrarLista();
  mostrarResposta();
  medir();
  adiantar();
  $('voltar').disabled = i === 0;
}

/** Guarda onde estão os pedaços de texto e as fileiras do placar, para os fios chegarem neles. */
function medir() {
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
    barra: ((r) => [r.x - palco.x, r.y - palco.y, r.width])($('roleta').getBoundingClientRect()),
    fileiras: [...$('finalistas').querySelectorAll('button[data-id]')].map((b) => {
      // A posição de chegada: a fileira pode estar deslizando.
      const r = b.parentElement.getBoundingClientRect();
      return {
        id: Number(b.dataset.id),
        p: Number(b.style.getPropertyValue('--p')),
        // No celular a lista fica embaixo da rede, e os fios descem pela direita.
        ate: [(innerWidth <= 600 ? r.right : r.x) - palco.x, r.y + r.height / 2 - palco.y],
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
  else if (i + 1 < conversa.passos.length) return irPara(i + 1, FASES[0].ate * 0.8);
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

const buscar = async (caminho, opcoes) => {
  const r = await fetch(new URL(caminho, AQUI), opcoes);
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

const chaveDe = (parte) => `${ficha.origem} ${ficha.bytes} ${parte}`;

async function conferirGuardada() {
  const banco = await gaveta.abrir();
  const chaves = (await gaveta.usar(banco, 'readonly', (g) => g.getAllKeys())) ?? [];
  banco?.close();
  guardada = { tudo: ficha.partes.every((p) => chaves.includes(chaveDe(p))), algo: chaves.length > 0 };
  mostrarLigada();
}

/** Tira a IA da memória e do disco, e volta para as respostas gravadas. */
async function apagar() {
  if (ligada) {
    vezDaConversa++;
    trabalhador.terminate();
    espera.clear();
    pedindo = false;
    ligada = false;
    ligando = null;
    desligadas.clear();
    marcarRisco();
    marcarCamadas();
    fecharNeuronio();
  }
  const banco = await gaveta.abrir();
  await gaveta.usar(banco, 'readwrite', (g) => g.clear());
  banco?.close();
  // O navegador pode ter uma segunda cópia no cache, que só o servidor consegue mandar limpar.
  fetch(new URL('limpar', AQUI), { cache: 'no-store' }).catch(() => {});
  await conferirGuardada();
  if (!conversa.gravada) await verGravacao(EXEMPLOS[0]);
  if (guardada.algo) avisar('Não consegui apagar a IA. Feche as outras abas desta página e tente de novo.', true);
  else avisar('IA apagada deste aparelho. As respostas gravadas continuam funcionando.');
}

$('apagar').onclick = () => {
  $('confirmar').returnValue = '';
  $('confirmar').showModal();
};
$('confirmar').onclose = () => {
  if ($('confirmar').returnValue !== 'sim') return;
  $('perguntar').focus();
  apagar();
};

async function baixarParte(parte, aoChegar, guardar) {
  // Quem vai para a gaveta não precisa de outra cópia no cache do navegador.
  const r = await buscar(`modelo/${parte}`, guardar ? { cache: 'no-store' } : undefined);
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
  if (guardada.tudo) return 'A IA já está guardada neste aparelho e não baixa de novo.';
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
    conferirGuardada();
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
    const contar = (n, oQue = 'Baixando') => {
      chegou += n;
      avisar(`${oQue} a IA: ${Math.round(chegou / 1e6)} de ${total} MB`);
    };
    contar(0, guardada.tudo ? 'Abrindo' : 'Baixando');
    const { rapido } = await pedir('abrir', { ficha, pecas: pecas.origem, neuronios: pecas.neuronios });
    const banco = await gaveta.abrir();
    await largarAntigos(banco);
    let em = 0;
    for (const parte of ficha.partes) {
      const chave = chaveDe(parte);
      let pedaco = await gaveta.usar(banco, 'readonly', (g) => g.get(chave));
      if (pedaco) contar(pedaco.byteLength, 'Abrindo');
      else {
        pedaco = await baixarParte(parte, contar, Boolean(banco));
        await gaveta.usar(banco, 'readwrite', (g) => g.put(pedaco, chave));
      }
      const n = pedaco.byteLength;
      await pedir('receber', { pedaco, em }, [pedaco]);
      em += n;
    }
    banco?.close();
    if (em !== ficha.bytes) throw new Error(`vieram ${em} bytes de ${ficha.bytes}`);
    await pedir('pronta');
    return rapido;
  };
  const rapido = await Promise.race([vir(), quebrou]);
  ligada = true;
  mostrarLigada();
  marcarCamadas();
  conferirGuardada();
  avisar(`IA ligada, calculando no seu aparelho.${rapido ? '' : ' Este navegador só tem o modo lento.'}`);
}

function mostrarLigada() {
  const b = $('perguntar');
  b.disabled = Boolean(ligando) && !ligada;
  b.textContent = ligada ? 'Perguntar' : b.disabled ? 'Ligando…' : 'Ligar a IA e perguntar';
  $('apagar').hidden = !ligada && (Boolean(ligando) || !guardada.algo);
  $('apagar').textContent = ligada || guardada.tudo ? `Apagar a IA (${megas()} MB)` : 'Apagar o que baixou';
  $('confirmar-texto').textContent =
    `${ligada || guardada.tudo ? `Isso libera ${megas()} MB. ` : ''}As respostas gravadas continuam funcionando. Para fazer as suas perguntas de novo, ela baixa outra vez.`;
  $('ousadia').disabled = !ligada;
  $('ousadia').title = ligada ? '' : 'Ligue a IA para mudar a ousadia';
  $('aviso-testes').textContent = ligada
    ? 'A IA está ligada. Cada teste roda lá em cima.'
    : `O primeiro usa uma resposta gravada. Os outros pedem a IA ligada, que ${guardada.tudo ? 'já está guardada neste aparelho' : `baixa ${megas()} MB uma vez só`}.`;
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

/** A pessoa escolhe outra peça no lugar da escolhida na palavra `k`, e a IA segue dali. */
function trocar(id, k) {
  vezDaConversa++;
  i = k;
  conversa.passos.length = i + 1;
  Object.assign(passoAtual(), { escolhida: id, trocada: true });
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
  const lista = [...todas.subarray(k * 8, k * 8 + 8)];
  const [cima, baixo] = forca >= 0 ? [lista.slice(0, 4), lista.slice(4)] : [lista.slice(4), lista.slice(0, 4)];
  const pecinhas = (ids, tipo) =>
    criar('p', { className: `pecinhas ${tipo}` }, ...ids.map((id) => criar('span', { textContent: nomeSolto(id, 1) })));
  const forcas = forcaPorPalavra(camada, n);
  const maior = Math.max(...forcas.map(([, f]) => f));
  const caixa = $('neuronio');
  caixa.replaceChildren(
    criar('h3', { textContent: `Neurônio ${numero(n + 1)} da camada ${camada + 1}` }),
    criar('p', {}, ...frase(`Nesta palavra, foi o *${em + 1}º mais forte* dos ${numero(ficha.neuronios)} da camada.`)),
    criar('h4', { textContent: 'Quanto ele acendeu em cada palavra' }),
    criar(
      'ol',
      { className: 'forcas' },
      ...forcas.map(([id, f], j) =>
        criar(
          'li',
          { className: j === forcas.length - 1 ? 'agora' : '' },
          criar('span', { textContent: f ? numero(f, 1) : 'fraco' }),
          criar('i', { estilo: { height: `${Math.max(2, (f / maior) * 44)}px` } }),
          criar('b', { textContent: nome(id) }),
        ),
      ),
    ),
    criar('h4', { textContent: 'Pedaços de palavra que ele ajuda' }),
    pecinhas(cima, 'ajuda'),
    criar('h4', { textContent: 'Pedaços que ele atrapalha' }),
    pecinhas(baixo, 'atrapalha'),
    criar('p', {
      className: 'legenda',
      textContent: `Parece sem sentido, e é assim mesmo: sozinho ele quase não diz nada. A resposta sai dos ${numero(ficha.camadas * ficha.neuronios)} juntos.`,
    }),
    criar('button', { type: 'button', textContent: '✕', ariaLabel: 'Fechar', onclick: fecharNeuronio }),
  );
  caixa.hidden = false;
}

/** Quanto o neurônio acendeu nas últimas palavras, até a de agora. Zero quando ficou fora dos mais fortes da camada. */
function forcaPorPalavra(camada, n) {
  const primeira = Math.max(0, i - 5);
  return conversa.passos.slice(primeira, i + 1).map((passo) => {
    const por = passo.onde.length / ficha.camadas;
    const em = passo.onde.subarray(camada * por, (camada + 1) * por).indexOf(n);
    return [passo.escolhida, em < 0 ? 0 : Math.abs(passo.quanto[camada * por + em])];
  });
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
    veja: 'Com a ousadia em zero ela pega sempre a primeira da lista. Repita a pergunta: sai igual, palavra por palavra.',
    viva: () => testar('Por que o céu é azul?', 0),
  },
  {
    nome: 'Com ousadia demais, ela viaja',
    veja: 'Em 1,5 o raio cai mais vezes em palavras com pouca chance. Uma escolha estranha puxa a próxima.',
    viva: () => testar('Por que o céu é azul?', 1.5),
  },
  {
    nome: 'Tire a primeira camada e ela desaprende a falar',
    veja: 'Saem pedaços sem sentido. Depois tire só a última: a frase continua de pé. O começo organiza o texto para todas as outras camadas.',
    viva: () => testar('Por que o céu é azul?', 0.2, 1),
  },
  {
    nome: 'Troque uma palavra e mude o futuro',
    veja: 'Pause e clique em outra palavra da lista. Ela segue dali como se tivesse escolhido, porque só enxerga o texto, e não quem escreveu.',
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
  ...TAMANHOS.map(([qual, quantos, camadas, n, estimado]) =>
    criar(
      'div',
      {},
      criar('span', {}, qual, criar('small', { textContent: quantos }), criar('small', { textContent: camadas })),
      criar(
        'i',
        { estilo: { width: `${(n / MAIOR) * 100}%` }, className: estimado ? 'estimado' : '' },
        ...(estimado ? [criar('em', { textContent: 'estimativa' })] : []),
      ),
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
  conferirGuardada().then(() => {
    if (conversa.gravada && !ligando) avisar(convite());
  });
  await verGravacao(EXEMPLOS[0]);
} catch (e) {
  console.error(e);
  avisar('A página não abriu por completo. Recarregue para tentar de novo.', true);
}
