// Grava as respostas de exemplo que a página mostra antes de a pessoa ligar a IA.
// Uso: node ferramentas/gravar.mjs
import { writeFileSync } from 'node:fs';
import { sortear } from '../ia.js';
import { guardar } from '../trilha.js';
import { abrir } from './abrir.mjs';

const EXEMPLOS = [
  { nome: 'capital', pergunta: 'Qual é a capital do Brasil?', semente: 3, ousadia: 0.2 },
  { nome: 'ceu', pergunta: 'Por que o céu é azul?', semente: 3, ousadia: 0.2 },
  { nome: 'peso', pergunta: 'O que pesa mais, 1 kg de ferro ou 1 kg de algodão?', semente: 3, ousadia: 0.2 },
];

const ia = abrir();
for (const { nome, pergunta, semente, ousadia } of EXEMPLOS) {
  let s = semente;
  const acaso = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const ids = [...ia.perguntar(pergunta)];
  const passos = [];
  let resposta = '';
  while (passos.length < 60) {
    const passo = ia.pensar(ousadia);
    const sorte = acaso();
    const escolhida = sortear(passo.finalistas, sorte);
    passos.push(guardar(passo, sorte, escolhida));
    ia.escrever(escolhida);
    if (escolhida === ia.f.fim) break;
    resposta += ia.pecas.texto(escolhida);
  }
  const texto = JSON.stringify({ pergunta, ousadia, ids, passos });
  writeFileSync(new URL(`../gravacoes/${nome}.json`, import.meta.url), texto);
  console.log(`${nome}: ${passos.length} passos, ${(texto.length / 1024).toFixed(0)} KB:${resposta}`);
}
