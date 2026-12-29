// O modelo de linguagem inteiro, em contas comuns: nenhuma biblioteca. Roda no navegador e no Node.
import { NUCLEO } from './nucleo.js';

/** Quantas peças cabem em uma conversa. */
export const LIMITE = 384;
/** Quantos neurônios de cada camada a tela acende por palavra. */
export const ACESOS = 128;
/** Quantas ligações entre uma camada e a próxima a tela desenha. */
export const LIGACOES = 24;
/** Quantas multiplicações da conta de um neurônio aparecem uma a uma: as que mais pesam. */
const PARCELAS = 3;
/** O aviso de que o aparelho não tem memória livre para os pesos. */
export const SEM_MEMORIA = 'sem memória';
/** Quantas peças do placar vão com a nota para a tela: as maiores. */
export const PLACAR = 2000;
/** Só as mais bem colocadas entram no sorteio. */
export const FINALISTAS = 40;
/** Desconto na nota do que já foi escrito, para a IA não ficar repetindo. */
const REPETIDA = 1.1;
const GRUPO = 32;
/** Quantas peças de pergunta cabem, sobrando espaço para a resposta. */
const PERGUNTA = 180;
/** O recado que vai antes de toda pergunta. Com ele as respostas saem curtas e com menos invenção. */
export const INSTRUCAO =
  'Você é um professor brasileiro. Responda apenas o que foi perguntado, com uma frase curta, simples e correta.';

const meioParaReal = (() => {
  const tabela = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    const e = (i >> 10) & 31;
    const f = i & 1023;
    const v = e === 0 ? f * 2 ** -24 : (1 + f / 1024) * 2 ** (e - 15);
    tabela[i] = i >> 15 ? -v : v;
  }
  return tabela;
})();

/** Corta o texto nas peças que o modelo conhece, sempre juntando primeiro os pares mais comuns. */
export class Pecas {
  constructor(pecas) {
    this.pecas = pecas;
    this.numero = new Map(pecas.map((p, i) => [p, i]));
    this.primeiroByte = this.numero.get('<0x00>');
    // O começo e o fim da pergunta, do jeito que ela viu no treino.
    const marca = (nome) => this.numero.get(nome);
    const linha = this.primeiroByte + 10;
    this.antes = [
      ...[
        marca('<|im_start|>'),
        ...this.cortar('system'),
        linha,
        ...this.cortar(INSTRUCAO),
        marca('<|im_end|>'),
        linha,
      ],
      ...[marca('<|im_start|>'), ...this.cortar('user'), linha],
    ];
    this.depois = [marca('<|im_end|>'), linha, marca('<|im_start|>'), ...this.cortar('assistant'), linha];
  }

  cortar(texto) {
    const partes = [];
    for (const letra of texto.replaceAll(' ', '▁')) {
      if (this.numero.has(letra)) partes.push(letra);
      // Letra que ela não conhece vai em bytes, os números que o computador usa para guardar o texto.
      else for (const b of new TextEncoder().encode(letra)) partes.push(this.primeiroByte + b);
    }
    for (;;) {
      let melhor = Number.POSITIVE_INFINITY;
      for (let i = 0; i + 1 < partes.length; i++) melhor = Math.min(melhor, this.juncao(partes[i], partes[i + 1]));
      if (melhor === Number.POSITIVE_INFINITY) break;
      for (let i = 0; i + 1 < partes.length; i++)
        if (this.juncao(partes[i], partes[i + 1]) === melhor) partes.splice(i, 2, partes[i] + partes[i + 1]);
    }
    return partes.map((p) => (typeof p === 'number' ? p : this.numero.get(p)));
  }

  /** A vez desta junção: primeiro as peças mais comuns e, na mesma peça, a de começo mais longo. */
  juncao(a, b) {
    if (typeof a === 'number' || typeof b === 'number') return Number.POSITIVE_INFINITY;
    const i = this.numero.get(a + b);
    return i === undefined ? Number.POSITIVE_INFINITY : i * 1000 - a.length;
  }

  /** O byte que esta peça guarda, quando ela é só um pedaço de letra ou de emoji. */
  byte(id) {
    const b = id - this.primeiroByte;
    return b >= 0 && b < 256 ? b : -1;
  }

  /** O texto de uma peça, com o espaço de antes quando ela começa uma palavra. */
  texto(id) {
    const b = this.byte(id);
    if (b >= 0) return b < 128 ? String.fromCharCode(b) : '';
    return (this.pecas[id] ?? '').replaceAll('▁', ' ');
  }

  /** O texto de várias peças, uma a uma. Um emoji feito de vários bytes sai inteiro na última. */
  textos(ids) {
    let leitor = new TextDecoder();
    return ids.map((id) => {
      const b = this.byte(id);
      if (b >= 0) return leitor.decode(Uint8Array.of(b), { stream: true });
      leitor = new TextDecoder();
      return this.texto(id);
    });
  }
}

/** As duas contas do núcleo em JavaScript puro, para navegador sem WebAssembly. */
const nucleoLento = (memoria) => ({
  inicio: () => 16,
  arredondar(x, q, e, n) {
    const X = new Float32Array(memoria, x, n);
    const Q = new Int16Array(memoria, q, n);
    const E = new Float32Array(memoria, e, n / GRUPO);
    for (let g = 0; g < n; g += GRUPO) {
      let maior = 0;
      for (let i = g; i < g + GRUPO; i++) maior = Math.max(maior, Math.abs(X[i]));
      E[g / GRUPO] = maior / 32767;
      for (let i = g; i < g + GRUPO; i++) Q[i] = maior ? Math.round((X[i] / maior) * 32767) : 0;
    }
  },
  multiplicar(w, ew, x, ex, y, linhas, colunas) {
    const grupos = colunas / GRUPO;
    const W = new Uint8Array(memoria, w, (linhas * colunas) / 2);
    const EW = new Float32Array(memoria, ew, linhas * grupos);
    const X = new Int16Array(memoria, x, colunas);
    const EX = new Float32Array(memoria, ex, grupos);
    const Y = new Float32Array(memoria, y, linhas);
    let p = 0;
    let e = 0;
    for (let l = 0; l < linhas; l++) {
      let soma = 0;
      for (let g = 0; g < grupos; g++) {
        let s = 0;
        const c = g * GRUPO;
        for (let i = 0; i < 16; i++, p++) s += ((W[p] & 15) - 8) * X[c + i] + ((W[p] >> 4) - 8) * X[c + i + 16];
        soma += s * EW[e++] * EX[g];
      }
      Y[l] = soma;
    }
  },
});

/** Os índices dos maiores valores, do maior para o menor. */
export function maiores(v, quantos) {
  const ids = new Uint32Array(quantos);
  const vals = new Float32Array(quantos).fill(Number.NEGATIVE_INFINITY);
  // Monte com o menor dos escolhidos em cima: quase todos os valores são recusados com uma comparação só.
  for (let i = 0; i < v.length; i++) {
    if (!(v[i] > vals[0])) continue;
    let p = 0;
    for (;;) {
      let f = 2 * p + 1;
      if (f >= quantos) break;
      if (f + 1 < quantos && vals[f + 1] < vals[f]) f++;
      if (vals[f] >= v[i]) break;
      vals[p] = vals[f];
      ids[p] = ids[f];
      p = f;
    }
    vals[p] = v[i];
    ids[p] = i;
  }
  return Array.from(ids)
    .filter((_, i) => vals[i] !== Number.NEGATIVE_INFINITY)
    .sort((a, b) => v[b] - v[a]);
}

/** Transforma notas em chances que somam 1. */
export function chances(notas, ousadia = 1) {
  let maior = Number.NEGATIVE_INFINITY;
  for (const n of notas) if (n > maior) maior = n;
  let soma = 0;
  const p = new Float32Array(notas.length);
  for (let i = 0; i < p.length; i++) {
    p[i] = Math.exp((notas[i] - maior) / ousadia);
    soma += p[i];
  }
  for (let i = 0; i < p.length; i++) p[i] /= soma;
  return p;
}

export class IA {
  constructor(ficha, pecas, neuronios, { lento = false } = {}) {
    this.f = ficha;
    this.pecas = new Pecas(pecas);
    this.cabecaK = ficha.guardadas * ficha.cabeca;
    /** O tamanho da saída de cada neurônio: com ele dá para comparar um com o outro. */
    this.tamanhos = Float32Array.from(neuronios.tamanhos);
    this.preparar(lento);
    this.desligadas = new Set();
    this.recomecar();
  }

  preparar(lento) {
    const { f } = this;
    const matrizes = Object.values(f.tensores).filter((t) => t.escalas !== undefined);
    const escalas = matrizes.reduce((s, t) => s + (t.forma[0] * t.forma[1]) / GRUPO, 0);
    const rascunho = (f.pecas + 16 * f.neuronios) * 4;
    const precisa = 65536 * 2 + f.bytes + escalas * 4 + rascunho;
    this.rapido = false;
    if (!lento) {
      try {
        const memoria = new WebAssembly.Memory({ initial: Math.ceil(precisa / 65536) + 1 });
        const bytes = Uint8Array.from(atob(NUCLEO), (c) => c.charCodeAt(0));
        this.nucleo = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { memory: memoria } }).exports;
        this.memoria = memoria.buffer;
        this.rapido = true;
      } catch (e) {
        // Navegador antigo ou com WebAssembly bloqueado segue no modo lento. Sem memória, nem isso.
        if (e instanceof RangeError) throw new Error(SEM_MEMORIA);
      }
    }
    if (!this.rapido) {
      this.memoria = new ArrayBuffer(precisa);
      this.nucleo = nucleoLento(this.memoria);
    }
    let em = Math.ceil(this.nucleo.inicio() / 16) * 16;
    const reservar = (bytes) => {
      const aqui = em;
      em += Math.ceil(bytes / 16) * 16;
      return aqui;
    };
    this.base = reservar(f.bytes);
    this.onde = {};
    for (const [nome, t] of Object.entries(f.tensores)) {
      const [linhas, colunas] = t.forma;
      if (colunas === undefined) this.onde[nome] = { v: new Float32Array(this.memoria, this.base + t.em, linhas) };
      else this.onde[nome] = { w: this.base + t.em, linhas, colunas, e: reservar(((linhas * colunas) / GRUPO) * 4) };
    }
    const real = (n) => {
      const p = reservar(n * 4);
      return { p, v: new Float32Array(this.memoria, p, n) };
    };
    this.h = real(f.neuronios);
    this.hq = reservar(f.neuronios * 2);
    this.he = real(f.neuronios / GRUPO);
    const inteira = f.cabecas * f.cabeca;
    this.y = { q: real(inteira), k: real(this.cabecaK), v: real(this.cabecaK), s: real(f.largura) };
    this.porta = real(f.neuronios);
    this.sobe = real(f.neuronios);
    this.notas = real(f.pecas);
    this.guardaK = new Float32Array(f.camadas * LIMITE * this.cabecaK);
    this.guardaV = new Float32Array(f.camadas * LIMITE * this.cabecaK);
    const meia = f.cabeca / 2;
    this.giros = Float64Array.from({ length: meia }, (_, i) => 1 / f.teta ** (i / meia));
  }

  /** Guarda um pedaço do arquivo de pesos no lugar dele. */
  receber(pedaco, em) {
    new Uint8Array(this.memoria, this.base + em, pedaco.length).set(pedaco);
  }

  /** Com todos os pesos no lugar, abre as escalas. */
  pronta() {
    for (const [nome, t] of Object.entries(this.f.tensores)) {
      if (t.escalas === undefined) continue;
      const { e, linhas, colunas } = this.onde[nome];
      const n = (linhas * colunas) / GRUPO;
      const de = new Uint16Array(this.memoria, this.base + t.escalas, n);
      const para = new Float32Array(this.memoria, e, n);
      for (let i = 0; i < n; i++) para[i] = meioParaReal[de[i]];
    }
  }

  /** Um peso só, já no tamanho de verdade. */
  peso(nome, linha, coluna) {
    const { w, e, colunas } = this.onde[nome];
    const i = linha * colunas + coluna;
    const g = Math.floor(i / GRUPO);
    const r = i % GRUPO;
    this.bytes ??= new Uint8Array(this.memoria);
    const b = this.bytes[w + g * 16 + (r % 16)];
    return ((r < 16 ? b & 15 : b >> 4) - 8) * new Float32Array(this.memoria, e + g * 4, 1)[0];
  }

  linha(nome, l) {
    const { w, e, colunas } = this.onde[nome];
    const grupos = colunas / GRUPO;
    const W = new Uint8Array(this.memoria, w + (l * colunas) / 2, colunas / 2);
    const E = new Float32Array(this.memoria, e + l * grupos * 4, grupos);
    const v = new Float32Array(colunas);
    for (let g = 0; g < grupos; g++)
      for (let i = 0; i < 16; i++) {
        const b = W[g * 16 + i];
        v[g * GRUPO + i] = ((b & 15) - 8) * E[g];
        v[g * GRUPO + i + 16] = ((b >> 4) - 8) * E[g];
      }
    return v;
  }

  /** Os pesos pelos quais um neurônio fala com o resto da rede. */
  saidaDoNeuronio(camada, n) {
    return Float32Array.from({ length: this.f.largura }, (_, l) => this.peso(`${camada}.desce`, l, n));
  }

  recomecar() {
    this.ids = [];
    this.escritas = 0;
    this.lidas = 0;
  }

  normalizar(x, norma) {
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const r = 1 / Math.sqrt(s / x.length + this.f.eps);
    const h = this.h.v;
    const n = this.onde[norma].v;
    for (let i = 0; i < x.length; i++) h[i] = x[i] * r * n[i];
  }

  /** Acerta o tamanho de cada cabeça e gira os números dela conforme a posição da peça no texto. */
  situarNoTexto(t, norma, pos) {
    const D = this.f.cabeca;
    const n = this.onde[norma].v;
    for (let a = 0; a < t.length; a += D) {
      let s = 0;
      for (let i = 0; i < D; i++) s += t[a + i] ** 2;
      const r = 1 / Math.sqrt(s / D + this.f.eps);
      for (let i = 0; i < D; i++) t[a + i] *= r * n[i];
      for (let i = 0; i < D / 2; i++) {
        const cos = Math.cos(pos * this.giros[i]);
        const sen = Math.sin(pos * this.giros[i]);
        const [x, y] = [t[a + i], t[a + i + D / 2]];
        t[a + i] = x * cos - y * sen;
        t[a + i + D / 2] = y * cos + x * sen;
      }
    }
  }

  arredondar(n) {
    this.nucleo.arredondar(this.h.p, this.hq, this.he.p, n);
  }

  vezes(nome, saida) {
    const { w, e, linhas, colunas } = this.onde[nome];
    this.nucleo.multiplicar(w, e, this.hq, this.he.p, saida.p, linhas, colunas);
    return saida.v;
  }

  notasDe(x) {
    this.normalizar(x, 'norma');
    this.arredondar(this.f.largura);
    const n = this.vezes('entrada', this.notas);
    // Marcas internas do modelo, que não são texto.
    n[0] = n[1] = Number.NEGATIVE_INFINITY;
    n.fill(Number.NEGATIVE_INFINITY, this.pecas.pecas.length);
    return n;
  }

  /** Passa uma peça pelas camadas. Com `ver`, anota tudo que aconteceu lá dentro. */
  passar(id, ver) {
    const { f } = this;
    const { largura: L, cabecas: C, neuronios: N, cabeca: D } = f;
    const { cabecaK: K } = this;
    /** Quantas cabeças da pergunta usam a mesma cabeça guardada. */
    const juntas = C / f.guardadas;
    const pos = this.lidas++;
    const x = this.linha('entrada', id);
    const visto = ver && {
      ativacoes: new Float32Array(f.camadas * N),
      chegam: new Float32Array(f.camadas * L),
      atencao: new Float32Array(f.camadas * (pos + 1)),
      palpites: [],
    };
    for (let c = 0; c < f.camadas; c++) {
      const ligada = !this.desligadas.has(c);
      if (ligada) {
        this.normalizar(x, `${c}.norma1`);
        this.arredondar(L);
        const q = this.vezes(`${c}.q`, this.y.q);
        const k = this.vezes(`${c}.k`, this.y.k);
        const v = this.vezes(`${c}.v`, this.y.v);
        this.situarNoTexto(q, `${c}.normaq`, pos);
        this.situarNoTexto(k, `${c}.normak`, pos);
        const base = c * LIMITE * K;
        this.guardaK.set(k, base + pos * K);
        this.guardaV.set(v, base + pos * K);
        const h = this.h.v;
        h.fill(0, 0, C * D);
        const notas = new Float32Array(pos + 1);
        for (let j = 0; j < C; j++) {
          const a = j * D;
          const g = base + Math.floor(j / juntas) * D;
          for (let t = 0; t <= pos; t++) {
            let s = 0;
            const o = g + t * K;
            for (let i = 0; i < D; i++) s += q[a + i] * this.guardaK[o + i];
            notas[t] = s / Math.sqrt(D);
          }
          const p = chances(notas);
          for (let t = 0; t <= pos; t++) {
            const o = g + t * K;
            for (let i = 0; i < D; i++) h[a + i] += p[t] * this.guardaV[o + i];
            if (visto) visto.atencao[c * (pos + 1) + t] += p[t] / C;
          }
        }
        this.arredondar(C * D);
        const s = this.vezes(`${c}.o`, this.y.s);
        for (let i = 0; i < L; i++) x[i] += s[i];

        this.normalizar(x, `${c}.norma2`);
        this.arredondar(L);
        if (visto) this.chegando(visto.chegam.subarray(c * L, (c + 1) * L));
        const porta = this.vezes(`${c}.porta`, this.porta);
        const sobe = this.vezes(`${c}.sobe`, this.sobe);
        for (let i = 0; i < N; i++) this.h.v[i] = (porta[i] / (1 + Math.exp(-porta[i]))) * sobe[i];
        if (visto) visto.ativacoes.set(this.h.v, c * N);
        this.arredondar(N);
        const d = this.vezes(`${c}.desce`, this.y.s);
        for (let i = 0; i < L; i++) x[i] += d[i];
      }
      if (visto) {
        const n = this.notasDe(x);
        const p = c === f.camadas - 1 ? null : chances(n);
        if (p) visto.palpites.push(maiores(p, 3).map((i) => [i, p[i]]));
      }
    }
    if (visto) {
      const p = chances(this.notas.v);
      visto.palpites.push(maiores(p, 3).map((i) => [i, p[i]]));
    }
    return visto;
  }

  /** Lê tudo que ainda não foi lido, menos a última peça: essa é a que se vê por dentro. */
  *ler() {
    while (this.lidas < this.ids.length - 1) {
      this.passar(this.ids[this.lidas], false);
      yield this.lidas;
    }
  }

  /** Mudou alguma camada: o que estava guardado não vale mais. */
  desligar(camadas) {
    if (camadas.length === this.desligadas.size && camadas.every((c) => this.desligadas.has(c))) return;
    this.desligadas = new Set(camadas);
    this.lidas = 0;
  }

  /** Calcula a próxima palavra e mostra o caminho. Não escreve nada: quem escolhe é `sortear`. */
  pensar(ousadia) {
    const { f } = this;
    const comeco = performance.now();
    for (const _ of this.ler());
    if (this.lidas === this.ids.length) this.lidas--;
    const visto = this.passar(this.ids.at(-1), true);
    this.ultimasNotas = this.notas.v.slice();
    const N = f.neuronios;

    const onde = new Uint16Array(f.camadas * ACESOS);
    const quanto = new Float32Array(f.camadas * ACESOS);
    const tops = [];
    for (let c = 0; c < f.camadas; c++) {
      const forca = new Float32Array(N);
      for (let i = 0; i < N; i++) forca[i] = Math.abs(visto.ativacoes[c * N + i]) * this.tamanhos[c * N + i];
      const top = maiores(forca, ACESOS);
      tops.push(top);
      for (const [i, n] of top.entries()) {
        onde[c * ACESOS + i] = n;
        quanto[c * ACESOS + i] = visto.ativacoes[c * N + n];
      }
    }
    return {
      n: this.ids.length,
      onde,
      quanto,
      atencao: visto.atencao,
      palpites: visto.palpites,
      contas: this.contas(tops, visto),
      ...this.ligacoes(tops, visto.ativacoes),
      ...this.placar(ousadia),
      ms: performance.now() - comeco,
    };
  }

  /** Os números que estão entrando na conta agora, como o núcleo usa. */
  chegando(para) {
    const q = new Int16Array(this.memoria, this.hq, para.length);
    for (let i = 0; i < para.length; i++) para[i] = q[i] * this.he.v[Math.floor(i / GRUPO)];
  }

  /**
   * A conta do neurônio mais forte de cada camada. Ele faz duas somas de número que chega vezes peso.
   * A primeira passa por uma curva, a porta, e multiplica a segunda. O resultado é a ativação.
   */
  contas(tops, { chegam, ativacoes }) {
    const { largura: L, neuronios: N } = this.f;
    return tops.map(([n], c) => {
      if (this.desligadas.has(c)) return null;
      const x = chegam.subarray(c * L, (c + 1) * L);
      const pesos = this.linha(`${c}.porta`, n);
      const outros = this.linha(`${c}.sobe`, n);
      const partes = pesos.map((w, i) => w * x[i]);
      const somar = (v) => v.reduce((s, y) => s + y, 0);
      return {
        n,
        partes: maiores(partes.map(Math.abs), PARCELAS).map((i) => [x[i], pesos[i]]),
        soma: somar(partes),
        outra: somar(outros.map((w, i) => w * x[i])),
        ativacao: ativacoes[c * N + n],
      };
    });
  }

  /** Quanto cada neurônio forte de uma camada mexe com os fortes da próxima: ativação vezes peso. */
  ligacoes(tops, ativacoes) {
    const FORTES = 14;
    const { camadas, neuronios: N } = this.f;
    const pares = new Uint16Array((camadas - 1) * LIGACOES * 2);
    const forcas = new Float32Array((camadas - 1) * LIGACOES);
    for (let c = 0; c + 1 < camadas; c++) {
      if (this.desligadas.has(c) || this.desligadas.has(c + 1)) continue;
      const de = tops[c].slice(0, FORTES);
      const para = tops[c + 1].slice(0, FORTES);
      const saidas = de.map((n) => this.saidaDoNeuronio(c, n));
      const entradas = para.map((n) => this.linha(`${c + 1}.porta`, n));
      const f = new Float32Array(de.length * para.length);
      for (const [i, s] of saidas.entries())
        for (const [j, e] of entradas.entries()) {
          let soma = 0;
          for (let k = 0; k < s.length; k++) soma += s[k] * e[k];
          f[i * para.length + j] = soma * ativacoes[c * N + de[i]];
        }
      for (const [i, k] of maiores(f.map(Math.abs), LIGACOES).entries()) {
        const em = c * LIGACOES + i;
        pares[em * 2] = de[Math.floor(k / para.length)];
        pares[em * 2 + 1] = para[k % para.length];
        forcas[em] = f[k];
      }
    }
    return { pares, forcas };
  }

  /** As notas viram chances. Mudar a ousadia só refaz esta parte. */
  placar(ousadia) {
    const notas = this.ultimasNotas.slice();
    for (const id of new Set(this.ids.slice(this.ids.length - this.escritas)))
      notas[id] = notas[id] > 0 ? notas[id] / REPETIDA : notas[id] * REPETIDA;
    const p = chances(notas, Math.max(ousadia, 0.01));
    const ids = maiores(notas, PLACAR);
    const finalistas = ids.slice(0, ousadia < 0.05 ? 1 : FINALISTAS);
    const soma = finalistas.reduce((s, i) => s + p[i], 0);
    return {
      placarIds: Uint16Array.from(ids),
      placar: Float32Array.from(ids, (i) => notas[i]),
      finalistas: finalistas.map((i) => [i, p[i] / soma]),
    };
  }

  escrever(id) {
    this.situar([...this.ids, id], this.escritas + 1);
  }

  /** Põe a conversa neste ponto, aproveitando tudo que já foi lido e continua igual. */
  situar(ids, escritas) {
    let iguais = 0;
    while (iguais < ids.length && ids[iguais] === this.ids[iguais]) iguais++;
    this.lidas = Math.min(this.lidas, iguais);
    this.ids = [...ids];
    this.escritas = escritas;
  }

  /** O que a IA lê antes de responder: a pergunta entre as duas marcas que ela aprendeu no treino. */
  perguntar(texto) {
    const { antes, depois } = this.pecas;
    const pergunta = this.pecas.cortar(texto.trim().replace(/\s+/g, ' ')).slice(0, PERGUNTA);
    this.situar([...antes, ...pergunta, ...depois], 0);
    return this.ids;
  }
}

/** Gira a roleta: cada finalista ocupa um pedaço do tamanho da chance dele. */
export function sortear(finalistas, acaso = Math.random()) {
  let soma = 0;
  for (const [id, p] of finalistas) {
    soma += p;
    if (acaso < soma) return id;
  }
  return finalistas.at(-1)[0];
}
