// O desenho da rede: 86.016 pontos, um por neurônio de verdade, em 28 fatias. Os pontos vão pela placa de vídeo;
// as ligações vão por cima, em uma tela comum.

const PONTOS_VS = `
attribute vec3 lugar; attribute float camada; attribute float antes; attribute float agora;
uniform vec2 giro; uniform vec4 quadro; uniform float frente; uniform float dpr; uniform vec2 tela; uniform float resto; uniform float fatias;
varying float luz; varying float qual;
void main() {
  float cy = cos(giro.x), sy = sin(giro.x), cx = cos(giro.y), sx = sin(giro.y);
  vec3 p = vec3(lugar.x * cy + lugar.z * sy, lugar.y, lugar.z * cy - lugar.x * sy);
  p = vec3(p.x, p.y * cx - p.z * sx, p.z * cx + p.y * sx);
  float e = 4.2 / (4.2 - p.z);
  vec2 xy = quadro.xy + p.xy * vec2(1.0, -1.0) * quadro.z * e;
  gl_Position = vec4(xy / tela * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  float passou = clamp(frente - camada, 0.0, 1.0);
  float pico = passou * (1.0 - smoothstep(1.0, 2.6, frente - camada));
  luz = mix(antes * resto, agora * (0.62 + 0.38 * pico), passou);
  qual = camada / (fatias - 1.0);
  gl_PointSize = dpr * e * quadro.w * (1.8 + 17.0 * luz);
}`;
const PONTOS_FS = `
precision mediump float;
varying float luz; varying float qual;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  vec3 roxo = vec3(0.54, 0.27, 1.0), meio = vec3(0.36, 0.48, 1.0), azul = vec3(0.13, 0.74, 0.95);
  vec3 cor = qual < 0.5 ? mix(roxo, meio, qual * 2.0) : mix(meio, azul, qual * 2.0 - 1.0);
  cor = mix(cor, vec3(0.95, 0.96, 1.0), smoothstep(0.2, 0.8, luz) * (1.0 - d));
  float a = mix(0.44, 1.0, min(1.0, luz * 2.2)) * (luz > 0.02 ? pow(1.0 - d, 1.1) : 1.0 - d * 0.5);
  gl_FragColor = vec4(cor * a, a);
}`;

/** Até quantas vezes dá para aproximar. */
const PERTO = 12;

const OURO = Math.PI * (3 - Math.sqrt(5));

/** A cor de cada camada, a mesma dos pontos: do roxo da Eneven ao ciano. */
export function corDaCamada(c, camadas) {
  const [a, b, t] = c < camadas / 2 ? [[138, 69, 255], [92, 122, 255], 0] : [[92, 122, 255], [33, 189, 242], 1];
  const k = (c / (camadas - 1)) * 2 - t;
  return a.map((x, i) => Math.round(x + (b[i] - x) * k));
}

export class Cerebro {
  constructor(pontos, fios, { camadas, neuronios, parado }) {
    this.pontos = pontos;
    this.fios = fios;
    this.pincel = fios.getContext('2d');
    this.camadas = camadas;
    this.neuronios = neuronios;
    this.parado = parado;
    this.total = camadas * neuronios;
    this.giro = [0.36, 0.14];
    this.zoom = 1;
    /** Pontos de verdade por ponto da tela. Baixa num aparelho lento. */
    this.nitidez = Math.min(2, window.devicePixelRatio || 1);
    /** Quanto o centro da rede saiu do lugar, em pontos da tela. */
    this.desvio = [0, 0];
    this.frente = 0;
    this.agora = new Float32Array(this.total);
    this.antes = new Float32Array(this.total);
    this.lugares = new Float32Array(this.total * 3);
    this.montar();
    this.ligarPlaca();
  }

  montar() {
    const camadaDe = new Float32Array(this.total);
    // Embaralho sempre igual: vizinhos de número não têm nada a ver um com o outro.
    let s = 7;
    const acaso = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let c = 0; c < this.camadas; c++) {
      const k = (c + 0.5) / this.camadas;
      const raio = 0.4 + 0.66 * Math.sin(Math.PI * k ** 0.86) ** 0.72;
      for (let i = 0; i < this.neuronios; i++) {
        const r = Math.sqrt((i + 0.5) / this.neuronios);
        const a = i * OURO + c;
        const dobra = 1 + 0.05 * Math.sin(a * 5 + c * 1.7) * r;
        const em = (c * this.neuronios + i) * 3;
        this.lugares[em] = (k - 0.5) * 3.7 + (acaso() - 0.5) * 0.05 - (r * r - 0.5) * (k - 0.5) * 0.3;
        this.lugares[em + 1] = Math.sin(a) * r * raio * dobra;
        this.lugares[em + 2] = Math.cos(a) * r * raio * dobra * 0.7;
        camadaDe[c * this.neuronios + i] = c;
      }
    }
    this.camadaDe = camadaDe;
  }

  ligarPlaca() {
    const gl = this.pontos.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
    this.gl = gl;
    if (!gl) return;
    const programa = gl.createProgram();
    for (const [tipo, fonte] of [
      [gl.VERTEX_SHADER, PONTOS_VS],
      [gl.FRAGMENT_SHADER, PONTOS_FS],
    ]) {
      const parte = gl.createShader(tipo);
      gl.shaderSource(parte, fonte);
      gl.compileShader(parte);
      gl.attachShader(programa, parte);
    }
    gl.linkProgram(programa);
    gl.useProgram(programa);
    const lista = (nome, dados, n) => {
      const b = gl.createBuffer();
      const onde = gl.getAttribLocation(programa, nome);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, dados, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(onde);
      gl.vertexAttribPointer(onde, n, gl.FLOAT, false, 0, 0);
      return b;
    };
    lista('lugar', this.lugares, 3);
    lista('camada', this.camadaDe, 1);
    this.listaAntes = lista('antes', this.antes, 1);
    this.listaAgora = lista('agora', this.agora, 1);
    this.u = Object.fromEntries(
      ['giro', 'quadro', 'frente', 'dpr', 'tela', 'resto', 'fatias'].map((n) => [
        n,
        gl.getUniformLocation(programa, n),
      ]),
    );
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (!this.ouvindo)
      this.pontos.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.gl = null;
      });
    if (!this.ouvindo) this.pontos.addEventListener('webglcontextrestored', () => this.ligarPlaca());
    this.ouvindo = true;
  }

  /** Recebe os neurônios acesos de uma palavra. A força de cada um é medida contra o mais forte da camada dele. */
  acender(passo, tamanhos, anterior) {
    this.passo = passo;
    this.antes = anterior ? this.brilhos(anterior, tamanhos) : new Float32Array(this.total);
    this.agora = this.brilhos(passo, tamanhos);
    const { gl } = this;
    if (!gl) return;
    for (const [b, v] of [
      [this.listaAntes, this.antes],
      [this.listaAgora, this.agora],
    ]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, v);
    }
  }

  brilhos({ onde, quanto }, tamanhos) {
    const v = new Float32Array(this.total);
    const porCamada = onde.length / this.camadas;
    for (let c = 0; c < this.camadas; c++) {
      const base = c * this.neuronios;
      const forca = (i) => Math.abs(quanto[c * porCamada + i]) * tamanhos[base + onde[c * porCamada + i]];
      let maior = 0;
      for (let i = 0; i < porCamada; i++) maior = Math.max(maior, forca(i));
      if (maior) for (let i = 0; i < porCamada; i++) v[base + onde[c * porCamada + i]] = (forca(i) / maior) ** 0.4;
    }
    return v;
  }

  medir(tela, area) {
    this.dpr = this.nitidez;
    this.tela = tela;
    for (const t of [this.pontos, this.fios]) {
      t.width = Math.round(tela.width * this.dpr);
      t.height = Math.round(tela.height * this.dpr);
    }
    this.area = area;
    this.enquadrar();
  }

  enquadrar() {
    const { area, zoom, desvio } = this;
    this.escala = Math.min(area.width / 4.15, area.height / 2.2) * zoom;
    // Nunca deixa a rede fugir inteira da tela.
    const folga = [(this.escala * 4.15 - this.escala * 0.6) / 2, (this.escala * 2.2 - this.escala * 0.4) / 2];
    this.desvio = desvio.map((d, k) => (zoom === 1 ? 0 : Math.max(-folga[k], Math.min(folga[k], d))));
    this.centro = [area.x + area.width / 2 + this.desvio[0], area.y + area.height / 2 + this.desvio[1]];
  }

  /** Aproxima ou afasta sem tirar do lugar o ponto que está em (x, y). Sem ponto, vale o meio. */
  aproximar(vezes, x = this.area.x + this.area.width / 2, y = this.area.y + this.area.height / 2) {
    const novo = Math.max(1, Math.min(PERTO, this.zoom * vezes));
    const k = novo / this.zoom;
    const meio = [this.area.x + this.area.width / 2, this.area.y + this.area.height / 2];
    this.desvio = [x, y].map((p, i) => p + (this.centro[i] - p) * k - meio[i]);
    this.zoom = novo < 1.02 ? 1 : novo;
    this.enquadrar();
  }

  arrastar(dx, dy) {
    this.desvio = [this.desvio[0] + dx, this.desvio[1] + dy];
    this.enquadrar();
  }

  /** Onde um neurônio aparece na tela agora: a mesma conta da placa de vídeo. */
  projetar(i) {
    const [x, y, z] = this.lugares.subarray(i * 3, i * 3 + 3);
    const [gy, gx] = this.giroAgora;
    const px = x * Math.cos(gy) + z * Math.sin(gy);
    const pz = z * Math.cos(gy) - x * Math.sin(gy);
    const py = y * Math.cos(gx) - pz * Math.sin(gx);
    const e = 4.2 / (4.2 - (pz * Math.cos(gx) + y * Math.sin(gx)));
    return [this.centro[0] + px * this.escala * e, this.centro[1] - py * this.escala * e];
  }

  desenhar(tempo, { frente, atencao, saidas, raio, escolhido }) {
    if (!this.tela) return;
    const balanco = this.parado ? 0 : (Math.sin(tempo / 5200) * 0.2) / this.zoom ** 2;
    this.giroAgora = [this.giro[0] + balanco, this.giro[1]];
    this.frente = frente;
    const { gl, u, dpr, pincel: p } = this;
    if (gl) {
      gl.viewport(0, 0, this.pontos.width, this.pontos.height);
      gl.clearColor(0, 0, 0, 0);
      gl.disable(gl.SCISSOR_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (this.zoom > 1) {
        // De perto, a rede passa da borda. Corta para não cobrir o texto dos lados.
        const { x, y, width, height } = this.area;
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x * dpr, (this.tela.height - y - height) * dpr, width * dpr, height * dpr);
      }
      gl.uniform2f(u.giro, this.giroAgora[0], this.giroAgora[1]);
      gl.uniform4f(
        u.quadro,
        this.centro[0],
        this.centro[1],
        this.escala,
        Math.max(0.8, Math.min(1.25, this.escala / this.zoom / 200)) * Math.sqrt(this.zoom),
      );
      gl.uniform1f(u.frente, frente);
      gl.uniform1f(u.dpr, dpr);
      gl.uniform1f(u.resto, 0.6);
      gl.uniform1f(u.fatias, this.camadas);
      gl.uniform2f(u.tela, this.tela.width, this.tela.height);
      gl.drawArrays(gl.POINTS, 0, this.total);
    }
    p.setTransform(dpr, 0, 0, dpr, 0, 0);
    p.clearRect(0, 0, this.tela.width, this.tela.height);
    p.globalCompositeOperation = 'lighter';
    p.lineCap = 'round';
    p.save();
    if (this.zoom > 1) {
      p.beginPath();
      p.rect(this.area.x, this.area.y, this.area.width, this.area.height);
      p.clip();
    }
    this.fiosDeDentro(p, frente);
    if (escolhido !== undefined) this.marcar(p, escolhido);
    p.restore();
    this.fiosDeFora(p, atencao, saidas);
    if (raio) this.raio(p, raio);
    p.globalCompositeOperation = 'source-over';
  }

  fiosDeDentro(p, frente) {
    const { passo } = this;
    if (!passo) return;
    const vaos = this.camadas - 1;
    const por = passo.forcas.length / vaos;
    for (let c = 0; c < vaos; c++) {
      const t = Math.min(1, Math.max(0, frente - c - 0.6));
      if (!t) continue;
      const maior = Math.abs(passo.forcas[c * por]) || 1;
      const fresco = 1 - Math.min(1, Math.max(0, frente - c - 1.6) / 2);
      const [r, g, b] = corDaCamada(c, this.camadas);
      for (let i = c * por; i < (c + 1) * por; i++) {
        const f = Math.abs(passo.forcas[i]) / maior;
        if (!f) continue;
        const [x1, y1] = this.projetar(c * this.neuronios + passo.pares[i * 2]);
        const [x2, y2] = this.projetar((c + 1) * this.neuronios + passo.pares[i * 2 + 1]);
        p.strokeStyle = `rgb(${r} ${g} ${b} / ${(f * (0.45 + 0.55 * fresco)).toFixed(3)})`;
        p.lineWidth = 0.8 + f * (1.4 + 1.8 * fresco);
        p.beginPath();
        p.moveTo(x1, y1);
        p.lineTo(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
        p.stroke();
      }
    }
  }

  /** Curvas de fora para dentro (o que ela está lendo) e de dentro para fora (as palavras na frente). */
  fiosDeFora(p, atencao = [], saidas = []) {
    const curva = ([x1, y1], [x2, y2], cor, forca, deitada) => {
      p.strokeStyle = `rgb(${cor.join(' ')} / ${(0.12 + 0.7 * forca).toFixed(3)})`;
      p.lineWidth = 0.8 + forca * 3;
      p.beginPath();
      p.moveTo(x1, y1);
      if (deitada) p.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);
      else p.bezierCurveTo(x1, (y1 + y2) / 2, x2, (y1 + y2) / 2, x2, y2);
      p.stroke();
    };
    for (const { de, camada, forca } of atencao) {
      const meio = this.meioDaCamada(camada);
      curva(de, meio, corDaCamada(camada, this.camadas), forca, meio[0] - de[0] > Math.abs(meio[1] - de[1]));
    }
    for (const { ate, forca } of saidas) {
      const meio = this.meioDaCamada(this.camadas - 1);
      curva(
        meio,
        ate,
        corDaCamada(this.camadas - 1, this.camadas),
        forca,
        ate[0] - meio[0] > Math.abs(ate[1] - meio[1]),
      );
    }
  }

  /** O raio que sai da última camada e cai na peça. `semente` muda o ziguezague de tempos em tempos. */
  raio(p, { ate, caiu, semente }) {
    const de = this.meioDaCamada(this.camadas - 1);
    const [dx, dy] = [ate[0] - de[0], ate[1] - de[1]];
    const comprimento = Math.hypot(dx, dy) || 1;
    let s = (semente % 9973) + 1;
    const acaso = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647 - 0.5;
    };
    const TRECHOS = 14;
    const pontos = Array.from({ length: TRECHOS + 1 }, (_, k) => {
      const f = k / TRECHOS;
      // Treme no meio e fica preso nas duas pontas.
      const treme = acaso() * Math.min(60, comprimento * 0.12) * Math.sin(Math.PI * f);
      return [de[0] + dx * f - (dy / comprimento) * treme, de[1] + dy * f + (dx / comprimento) * treme];
    });
    const forca = caiu ? 1 : 0.7;
    p.lineJoin = 'round';
    for (const [largura, cor] of [
      [16, `rgb(123 47 255 / ${0.25 * forca})`],
      [7, `rgb(33 189 242 / ${0.6 * forca})`],
      [2.5, `rgb(255 255 255 / ${forca})`],
    ]) {
      p.strokeStyle = cor;
      p.lineWidth = largura;
      p.beginPath();
      for (const [k, ponto] of pontos.entries()) p[k ? 'lineTo' : 'moveTo'](...ponto);
      p.stroke();
    }
    const brilho = p.createRadialGradient(...ate, 0, ...ate, caiu ? 34 : 18);
    brilho.addColorStop(0, `rgb(255 255 255 / ${forca})`);
    brilho.addColorStop(0.35, `rgb(33 189 242 / ${0.6 * forca})`);
    brilho.addColorStop(1, 'rgb(33 189 242 / 0)');
    p.fillStyle = brilho;
    p.beginPath();
    p.arc(...ate, caiu ? 34 : 18, 0, Math.PI * 2);
    p.fill();
  }

  noVao(x, y) {
    const { area } = this;
    return x > area.x && x < area.x + area.width && y > area.y && y < area.y + area.height;
  }

  meioDaCamada(c) {
    // O primeiro ponto de cada fatia nasce no centro dela.
    const [x, y] = this.projetar(c * this.neuronios);
    if (this.zoom === 1) return [x, y];
    const { area } = this;
    return [Math.max(area.x, Math.min(area.x + area.width, x)), Math.max(area.y, Math.min(area.y + area.height, y))];
  }

  marcar(p, i) {
    const [x, y] = this.projetar(i);
    p.strokeStyle = '#f2f3fb';
    p.lineWidth = 2;
    p.beginPath();
    p.arc(x, y, 11, 0, Math.PI * 2);
    p.stroke();
  }

  /** O neurônio aceso mais perto do dedo ou do mouse. */
  achar(x, y) {
    let melhor = -1;
    let menor = 22 ** 2;
    for (let i = 0; i < this.total; i++) {
      if (this.agora[i] < 0.12 || this.camadaDe[i] >= this.frente) continue;
      const [a, b] = this.projetar(i);
      if (this.zoom > 1 && !this.noVao(a, b)) continue;
      // Entre dois quase no mesmo lugar, vale o mais aceso.
      const d = ((a - x) ** 2 + (b - y) ** 2) / (0.3 + this.agora[i]);
      if (d < menor) [menor, melhor] = [d, i];
    }
    return melhor;
  }
}
