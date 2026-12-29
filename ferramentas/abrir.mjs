import { readFileSync } from 'node:fs';
import { IA } from '../ia.js';

const pasta = new URL('../modelo/', import.meta.url);
const ler = (nome) => readFileSync(new URL(nome, pasta));

/** Abre a IA no Node, com os arquivos da pasta `modelo`. */
export function abrir(opcoes) {
  const ficha = JSON.parse(ler('ficha.json'));
  const ia = new IA(ficha, JSON.parse(ler('pecas.json')), JSON.parse(ler('neuronios.json')), opcoes);
  let em = 0;
  for (const parte of ficha.partes) {
    const p = ler(parte);
    ia.receber(p, em);
    em += p.length;
  }
  ia.pronta();
  return ia;
}
