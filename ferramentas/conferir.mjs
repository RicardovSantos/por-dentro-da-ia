// Confere a IA da página contra os números do modelo original, calculados com o PyTorch e guardados em original.json.
// Uso: node ferramentas/conferir.mjs
import { chances } from '../ia.js';
import { readFileSync } from 'node:fs';
import { abrir } from './abrir.mjs';

const casos = JSON.parse(readFileSync(new URL('original.json', import.meta.url)));
let falhas = 0;
const conferir = (certo, texto) => {
  if (!certo) falhas++;
  console.log(certo ? 'ok   ' : 'FALHA', texto);
};

const ia = abrir();
const lenta = abrir({ lento: true });
conferir(ia.rapido && !lenta.rapido, 'os dois modos abrem');
for (const { texto, ids, original, compacto } of casos) {
  const [, pergunta, resposta] = texto.match(/<\|im_start\|>user\n(.*)<\|im_end\|>\n.*\n(.*)$/) ?? [];
  const cortado = pergunta ? [...ia.perguntar(pergunta), ...ia.pecas.cortar(resposta)] : ia.pecas.cortar(texto);
  conferir(cortado.join() === ids.join(), `corta igual: ${JSON.stringify(pergunta ?? texto)}`);
  ia.recomecar();
  ia.situar(ids, 0);
  ia.pensar(1);
  const p = chances(ia.ultimasNotas);
  const desvio = (certas) => Math.max(...certas.map(([id, certa]) => Math.abs(p[id] - certa)));
  conferir(
    desvio(compacto) < 0.003,
    `mesma conta que o PyTorch com os pesos de 4 bits: ${desvio(compacto).toFixed(5)}`,
  );
  console.log(`      distância para o modelo sem compactar: ${desvio(original).toFixed(3)}`);
}
const curto = casos.at(-1).ids;

// A conta que aparece na tela tem de dar a ativação que o motor usou.
ia.recomecar();
ia.situar(curto, 0);
const erroDaConta = Math.max(
  ...ia.pensar(1).contas.map(({ soma, outra, ativacao }) => Math.abs((soma / (1 + Math.exp(-soma))) * outra - ativacao)),
);
conferir(erroDaConta < 1e-3, `a conta do neurônio na tela dá a ativação de verdade: ${erroDaConta.toFixed(6)}`);

for (const x of [ia, lenta]) x.situar(curto, 0);
const [a, b] = [ia.pensar(1), lenta.pensar(1)];
conferir(
  a.placarIds[0] === b.placarIds[0] && Math.abs(a.placar[0] - b.placar[0]) < 0.01,
  'o modo lento dá o mesmo resultado',
);

// Voltar atrás e seguir por outro caminho tem de dar o mesmo que começar do zero.
ia.situar([...curto, 1561, 1096], 2);
ia.pensar(1);
ia.situar([...curto, 1006], 1);
const voltou = ia.pensar(1).placar[0];
ia.recomecar();
ia.situar([...curto, 1006], 1);
conferir(Math.abs(ia.pensar(1).placar[0] - voltou) < 1e-6, 'voltar e trocar uma peça não deixa rastro');
process.exit(falhas ? 1 : 0);
