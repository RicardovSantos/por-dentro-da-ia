// Guarda em texto o que a IA fez por dentro, para a página mostrar uma resposta sem precisar baixar o modelo.

const paraTexto = (v) => {
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};
const deTexto = (t, Tipo) => new Tipo(Uint8Array.from(atob(t), (c) => c.charCodeAt(0)).buffer);

/** Encolhe números para um byte cada, guardando o maior deles à parte. */
function encolher(v) {
  const maior = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
  return [maior, paraTexto(Int8Array.from(v, (x) => Math.round((x / maior) * 127)))];
}
const esticar = ([maior, t]) => Float32Array.from(deTexto(t, Int8Array), (x) => (x / 127) * maior);

/** O mesmo, camada por camada: as últimas são bem mais fortes que as do meio. */
const CAMADAS = 28;
const porCamada = (v) =>
  Array.from({ length: CAMADAS }, (_, c) =>
    encolher(v.subarray((c * v.length) / CAMADAS, ((c + 1) * v.length) / CAMADAS)),
  );
const juntar = (partes) => Float32Array.from(partes.flatMap((p) => [...esticar(p)]));

const arredondar = (p) => Number(p.toPrecision(3));
const fino = (p) => Number(p.toPrecision(5));

export function guardar(passo, acaso, escolhida) {
  return {
    n: passo.n,
    onde: paraTexto(passo.onde),
    quanto: porCamada(passo.quanto),
    atencao: porCamada(passo.atencao),
    palpites: passo.palpites.map((c) => c.map(([id, p]) => [id, arredondar(p)])),
    contas: passo.contas.map(({ n, partes, soma, outra, ativacao }) => ({
      n,
      partes: partes.map((p) => p.map(fino)),
      soma: fino(soma),
      outra: fino(outra),
      ativacao: fino(ativacao),
    })),
    pares: paraTexto(passo.pares),
    forcas: encolher(passo.forcas),
    placarIds: paraTexto(passo.placarIds),
    placar: encolher(passo.placar),
    finalistas: passo.finalistas.map(([id, p]) => [id, arredondar(p)]),
    acaso: arredondar(acaso),
    escolhida,
  };
}

export function abrirPasso(g) {
  return {
    ...g,
    onde: deTexto(g.onde, Uint16Array),
    quanto: juntar(g.quanto),
    atencao: juntar(g.atencao),
    pares: deTexto(g.pares, Uint16Array),
    forcas: esticar(g.forcas),
    placarIds: deTexto(g.placarIds, Uint16Array),
    placar: esticar(g.placar),
  };
}
