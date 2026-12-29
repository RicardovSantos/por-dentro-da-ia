import { Cerebro, corDaCamada } from './cerebro.js';
import { ANTES, DEPOIS, Pecas, sortear } from './ia.js';
import { abrirPasso } from './trilha.js';

const $ = (id) => document.getElementById(id);
const AQUI = new URL('.', import.meta.url);
const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;

const FASES = [
  { nome: 'Ler', ate: 0.12 },
  { nome: 'Pensar', ate: 0.64 },
  { nome: 'Pontuar', ate: 0.82 },
  { nome: 'Sortear', ate: 1 },
];
const VELOCIDADES = [
  { nome: 'Aula', ms: 16000 },
  { nome: 'Normal', ms: 6000 },
  { nome: 'Rápido', ms: 900 },
];
const EXEMPLOS = [
  { nome: 'capital', pergunta: 'Qual é a capital do Brasil?' },
  { nome: 'ceu', pergunta: 'Por que o céu é azul?' },
  { nome: 'descobriu', pergunta: 'Quem descobriu o Brasil?' },
];
const TAMANHOS = [
  ['Esta aqui', '162 milhões', 0.162],
  ['GPT-2, de 2019', '1,5 bilhão', 1.5],
  ['GPT-3, de 2020', '175 bilhões', 175],
  ['Llama 3.1, de 2024', '405 bilhões', 405],
];
const FILEIRAS = 6;
const MAIS_LONGA = 90;

let ficha;
let pecas;
let tamanhos;
let empurra;
let cerebro;
let marcas;
/** O que está na tela: a pergunta, os passos já calculados e em que ponto do passo estamos. */
let conversa = { pergunta: '', base: [], passos: [], gravada: true, ousadia: 0.6 };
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
  const texto = pecas.texto(id);
  const limpo = texto.trim();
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
/** Até que camada o pensamento já chegou, de 0 a 12 e um pouco. */
const frente = () => dentro(1) * (ficha.camadas + 0.6) + (t >= FASES[1].ate ? 1.5 : 0);
const camadaAgora = () => Math.min(ficha.camadas - 1, Math.floor(dentro(1) * (ficha.camadas + 0.6)));

// O que ela lê

function agrupar(ids) {
  const itens = [];
  const n = conversa.base.length;
  const cercada =
    marcas.antes.every((id, k) => ids[k] === id) &&
    marcas.depois.every((id, k) => ids[n - marcas.depois.length + k] === id);
  for (let k = 0; k < ids.length; k++) {
    if (cercada && k === 0) {
      itens.push({ de: 0, ate: marcas.antes.length, marca: 'começo da pergunta' });
      k = marcas.antes.length - 1;
    } else if (cercada && k === n - marcas.depois.length) {
      itens.push({ de: k, ate: n, marca: 'fim da pergunta' });
      k = n - 1;
    } else itens.push({ de: k, ate: k + 1, id: ids[k] });
  }
  return itens;
}

function mostrarLido() {
  const passo = passoAtual();
  const ids = idsAte(i);
  const itens = agrupar(ids);
  const gruda = (item) => item?.id !== undefined && !/^\s/.test(pecas.texto(item.id));
  $('lido').replaceChildren(
    ...itens.map((item, k) => {
      const comeca = k === 0 || !gruda(item) || itens[k - 1].marca;
      const termina = !gruda(itens[k + 1]) || item.marca;
      const classe = [
        'peca',
        comeca && 'comeca',
        termina && 'termina',
        item.marca && 'marca',
        item.de >= conversa.base.length && 'dela',
      ];
      return criar(
        'span',
        { className: classe.filter(Boolean).join(' ') },
        item.marca ?? nome(item.id),
        criar('small', { textContent: item.marca ? `${item.ate - item.de} peças` : numero(item.id) }),
      );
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

const pincelGrade = $('grade').getContext('2d');
const imagem = pincelGrade.createImageData(200, 160);
let gradeFeita = '';

function pintarGrade(passo) {
  const varrido = Math.min(1, dentro(2) / 0.55);
  const cortado = t >= FASES[2].ate ? 1 : Math.max(0, (dentro(2) - 0.7) / 0.3);
  const chave = `${vezDaConversa} ${i} ${varrido.toFixed(2)} ${cortado.toFixed(1)}`;
  if (chave === gradeFeita) return;
  gradeFeita = chave;
  const d = imagem.data;
  const limite = varrido * 200;
  if (!passo.niveis) {
    passo.niveis = new Float32Array(32000);
    for (const [k, id] of passo.placarIds.entries())
      passo.niveis[id] = Math.max(0.04, 1 + Math.log(passo.placar[k] + 1e-9) / 15);
    passo.naFinal = new Set(passo.finalistas.map(([id]) => id));
  }
  for (let k = 0; k < 32000; k++) {
    const visto = k % 200 < limite;
    let v = visto ? passo.niveis[k] : 0;
    if (cortado && !passo.naFinal.has(k)) v *= 1 - 0.8 * cortado;
    const na = visto && Math.abs((k % 200) - limite) < 3 && varrido < 1 ? 0.5 : 0;
    const base = (k % 200) % 2 === Math.floor(k / 200) % 2 ? 1 : 0.8;
    d[k * 4] = 43 * base + 190 * v ** 2 + 60 * na;
    d[k * 4 + 1] = 39 * base + 200 * v + 120 * na;
    d[k * 4 + 2] = 86 * base + 165 * Math.sqrt(v) + 160 * na;
    d[k * 4 + 3] = 255;
  }
  pincelGrade.putImageData(imagem, 0, 0);
}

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
  $('alvo').style.left = `${(((escolhida % 200) + 0.5) / 200) * 100}%`;
  $('alvo').style.top = `${((Math.floor(escolhida / 200) + 0.5) / 160) * 100}%`;
}

// As camadas

function montarCamadas() {
  $('camadas').replaceChildren(
    ...Array.from({ length: ficha.camadas }, (_, c) =>
      criar(
        'button',
        { type: 'button', onclick: () => virarCamada(c), estilo: { '--cor': corDaCamada(c).join(' ') } },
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
  $('resposta').replaceChildren(
    ...feitos.map((p, k) => {
      const texto = p.escolhida === ficha.fim ? ' ■' : pecas.texto(p.escolhida);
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
    return `Antes de cada palavra, ela leva em conta tudo que veio antes: *${passo.n} peças*, contando a pergunta e o que já escreveu. Ela não vê letras. Cada peça tem um número, e esse número vira uma lista de 768 valores.`;
  if (fase === 1) {
    const c = camadaAgora();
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
    return `*Camada ${c + 1} de ${ficha.camadas}*: ${olhou.length ? `olhou mais para ${olhou.join(' e ')}, e ` : ''}seus 3.072 neurônios fizeram a conta. ${palpite}.`;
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
    return `As *32.000 peças* que ela conhece ganham nota ao mesmo tempo, mesmo as que não têm nada a ver. As ${passo.finalistas.length === 1 ? 'outras são descartadas e fica só a primeira' : `${passo.finalistas.length} melhores seguem`}. Na frente: *“${nome(id)}”*, com ${porcento(p)}.${efeito}`;
  }
  if (passo.trocada)
    return `Você escolheu *“${nome(passo.escolhida)}”* no lugar dela. Agora ela continua como se a ideia fosse dela.`;
  if (passo.escolhida === ficha.fim)
    return 'Saiu a peça *“fim da resposta”*. Parar também é uma escolha: é só mais uma das 32.000 peças.';
  const chance = passo.finalistas.find(([k]) => k === passo.escolhida)[1];
  if (passo.finalistas.length === 1)
    return `Com a ousadia em zero não há sorteio: vai sempre a primeira. Ela escreve *“${nome(passo.escolhida)}”* e começa tudo de novo.`;
  return `Agora é sorteio, e quem tem mais chance ocupa uma fatia maior. Saiu *“${nome(passo.escolhida)}”*, que tinha ${porcento(chance)}. Ela escreve e *começa tudo de novo* para a próxima.`;
}

// Cada quadro

let ultima = 0;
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
  const c = camadaAgora();
  const f = frente();
  for (const [k, b] of [...$('camadas').children].entries()) {
    const visto = f > k + 0.4;
    const [id, p] = passo.palpites[k][0];
    b.lastChild.textContent = desligadas.has(k) ? 'fora' : visto ? nome(id) : '';
    b.style.setProperty('--forca', visto && !desligadas.has(k) ? p : 0);
    b.classList.toggle('agora', fase === 1 && k === c);
  }
  const olhares = fase === 1 ? passo.olhares[c] : null;
  for (const [k, chip] of [...$('lido').children].entries()) {
    chip.style.setProperty(
      '--luz',
      olhares ? olhares[k] ** 1.5 : fase === 0 && dentro(0) * passo.itens.length > k ? 0.35 : 0,
    );
    chip.style.setProperty('--cor', `rgb(${corDaCamada(c).join(' ')})`);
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
  $('sorteio').textContent =
    passo.finalistas.length === 1 ? 'Ousadia zero: sem sorteio.' : 'Cada fatia é uma peça finalista.';
  const atual = $('resposta').lastElementChild;
  if (atual?.hidden === saiu) {
    atual.hidden = !saiu;
    $('resposta').scrollTop = $('resposta').scrollHeight;
  }
}

function quadro(agora) {
  requestAnimationFrame(quadro);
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
  cerebro.desenhar(agora, { frente: frente(), atencao, saidas, escolhido: selecionado });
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
  const palco = $('palco').getBoundingClientRect();
  const empilhado = innerWidth <= 1080;
  const caixa = $('lido').getBoundingClientRect();
  lugares = {
    chips: [...$('lido').children].map((e) => {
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

function ligar() {
  ligando ??= ligarMesmo().catch((e) => {
    ligando = null;
    trabalhador?.terminate();
    console.error(e);
    avisar(
      e.negado
        ? 'Este link não entrega os pesos da IA. Aqui dá para ver só as três respostas gravadas.'
        : 'Não consegui ligar a IA. Confira a internet e tente de novo.',
      true,
    );
    mostrarLigada();
    throw e;
  });
  return ligando;
}

async function ligarMesmo() {
  mostrarLigada();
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
    const total = Math.round(ficha.bytes / 1e6);
    let chegou = 0;
    const contar = (n) => {
      chegou += n;
      avisar(`Baixando a IA: ${Math.round(chegou / 1e6)} de ${total} MB`);
    };
    contar(0);
    const { rapido } = await pedir('abrir', { ficha, pecas: pecas.origem, neuronios: pecas.neuronios });
    const banco = await gaveta.abrir();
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
    : 'O primeiro usa uma resposta gravada. Os outros pedem a IA ligada, que baixa 91 MB uma vez só.';
  for (const b of $('testes').querySelectorAll('button'))
    if (b.dataset.viva) b.textContent = ligada ? 'Fazer' : 'Ligar e fazer';
}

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
  if (!ligando)
    avisar('Você está vendo uma resposta gravada desta IA. Para fazer a sua pergunta, ela baixa 91 MB, uma vez só.');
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

async function abrirNeuronio(k) {
  selecionado = k;
  const camada = Math.floor(k / ficha.neuronios);
  const n = k % ficha.neuronios;
  const passo = passoAtual();
  const por = passo.onde.length / ficha.camadas;
  const em = passo.onde.subarray(camada * por, (camada + 1) * por).indexOf(n);
  const forca = passo.quanto[camada * por + em];
  const lista = [...empurra.subarray(k * 8, k * 8 + 8)].map((id) => `“${nome(id)}”`);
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
  const tela = criar('canvas', { width: 96, height: 8 });
  const p = tela.getContext('2d');
  const img = p.createImageData(96, 8);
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
      textContent: 'Os 768 pesos de saída dele. Azul soma, roxo subtrai, escuro quase não conta.',
    }),
  );
}

{
  const vao = $('vao');
  let puxando = null;
  vao.onpointerdown = (e) => {
    puxando = { x: e.clientX, y: e.clientY, giro: [...cerebro.giro], andou: false };
    vao.setPointerCapture(e.pointerId);
  };
  vao.onpointermove = (e) => {
    if (!puxando) return;
    const dx = e.clientX - puxando.x;
    const dy = e.clientY - puxando.y;
    if (Math.hypot(dx, dy) > 6) puxando.andou = true;
    if (puxando.andou)
      cerebro.giro = [puxando.giro[0] + dx / 220, Math.max(-1, Math.min(1, puxando.giro[1] + dy / 260))];
  };
  vao.onpointerup = (e) => {
    const { andou } = puxando ?? {};
    puxando = null;
    if (andou || !passoAtual()) return;
    const palco = $('palco').getBoundingClientRect();
    const k = cerebro.achar(e.clientX - palco.x, e.clientY - palco.y);
    if (k < 0) return fecharNeuronio();
    tocar(false);
    abrirNeuronio(k);
  };
  vao.onpointercancel = () => {
    puxando = null;
  };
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
    veja: 'Pergunte quem descobriu o Brasil. Ela responde Cristóvão Colombo, em 1517, com a mesma firmeza de quando acerta. A porcentagem mede o que costuma vir depois no texto, não o que é verdade.',
    fazer: () => verGravacao(EXEMPLOS[2]),
  },
  {
    nome: 'Sem ousadia, sempre a mesma resposta',
    veja: 'Com a ousadia em zero ela pega sempre a primeira do placar. Repita a pergunta: sai igual, palavra por palavra.',
    viva: () => testar('Por que o céu é azul?', 0),
  },
  {
    nome: 'Com ousadia demais, ela viaja',
    veja: 'Em 1,5 as fatias da roleta ficam parecidas, e palavras improváveis começam a sair. Uma escolha estranha puxa a próxima.',
    viva: () => testar('Por que o céu é azul?', 1.5),
  },
  {
    nome: 'Tire a primeira camada e ela desaprende a falar',
    veja: 'Compare com tirar só a última: ela ainda monta frases, mas inventa palavras. O começo organiza o texto para todas as outras camadas.',
    viva: () => testar('Por que o céu é azul?', 0.6, 1),
  },
  {
    nome: 'Troque uma palavra e mude o futuro',
    veja: 'Pause e clique em outra finalista do placar. Ela segue dali como se tivesse escolhido, porque só enxerga o texto, e não quem escreveu.',
    viva: () => testar('O que é a fotossíntese?', 0.6),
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

// Se a página for atualizada com alguém escrevendo, a pergunta volta para o campo.
self.claude?.hot?.snapshot?.(() => ({ pergunta: $('pergunta').value }));
self.claude?.hot?.ready?.((d) => {
  $('pergunta').value ||= d?.pergunta ?? '';
});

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
  empurra = Uint16Array.from(n.empurra);
  marcas = { antes: pecas.cortar(ANTES), depois: pecas.cortar(`?${DEPOIS}`).slice(-6) };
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
  vigia.observe($('palco'));
  vigia.observe($('vao'));
  $('lido').addEventListener('scroll', medir, { passive: true });
  mostrarLigada();
  requestAnimationFrame(quadro);
  await verGravacao(EXEMPLOS[0]);
} catch (e) {
  console.error(e);
  avisar('A página não abriu por completo. Recarregue para tentar de novo.', true);
}
