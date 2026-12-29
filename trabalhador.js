// A IA roda aqui, fora da tela, para a animação não travar enquanto ela calcula.
import { IA } from './ia.js';

let ia;

const PEDIDOS = {
  abrir({ ficha, pecas, neuronios }) {
    ia = new IA(ficha, pecas, neuronios);
    return { rapido: ia.rapido };
  },
  receber({ pedaco, em }) {
    ia.receber(new Uint8Array(pedaco), em);
  },
  pronta() {
    ia.pronta();
  },
  cortar({ pergunta }) {
    return [...ia.perguntar(pergunta)];
  },
  pensar({ ids, escritas, ousadia, desligadas }) {
    ia.desligar(desligadas);
    ia.situar(ids, escritas);
    return ia.pensar(ousadia);
  },
  neuronio({ camada, n }) {
    return ia.saidaDoNeuronio(camada, n);
  },
};

self.onmessage = ({ data: { vez, tipo, ...dados } }) => {
  try {
    self.postMessage({ vez, certo: PEDIDOS[tipo](dados) });
  } catch (e) {
    self.postMessage({ vez, erro: String(e?.message ?? e) });
  }
};
