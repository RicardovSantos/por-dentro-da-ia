"""Calcula no PyTorch os números que `conferir.mjs` usa para conferir a IA da página, e grava em original.json.

Uso: pip install torch transformers numpy && python ferramentas/original.py pasta-do-modelo-original
"""

import json
import sys
from pathlib import Path

import numpy as np
import torch
from transformers import AutoModelForCausalLM, PreTrainedTokenizerFast

AQUI = Path(__file__).resolve().parent
MODELO = AQUI.parent / 'modelo'
CONVERSA = '<|im_start|>system\nVocê é um professor brasileiro. Responda apenas o que foi perguntado, com uma frase curta, simples e correta.<|im_end|>\n<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n'
TEXTOS = [
    CONVERSA.format('Por que o céu é azul?'),
    'Olá, tudo bem? Coração, pão de queijo e açaí',
    CONVERSA.format('Conte uma história curta sobre um gato.') + 'Era uma vez',
    'ação 😀 é ótima\n1. R$ 45,90 — “teste” 漢字',
    'A capital do Brasil é',
]
# Daqui para a frente são marcas internas, que não são texto.
N_PECAS = 49109
NOMES = {
    'norma1': 'input_layernorm', 'norma2': 'post_attention_layernorm',
    'q': 'self_attn.q_proj', 'k': 'self_attn.k_proj', 'v': 'self_attn.v_proj', 'o': 'self_attn.o_proj',
    'porta': 'mlp.gate_proj', 'sobe': 'mlp.up_proj', 'desce': 'mlp.down_proj',
    'normaq': 'self_attn.q_norm', 'normak': 'self_attn.k_norm', 'norma': 'model.norm', 'entrada': 'model.embed_tokens',
}


def compactados() -> dict[str, torch.Tensor]:
    ficha = json.loads((MODELO / 'ficha.json').read_text())
    dados = b''.join((MODELO / p).read_bytes() for p in ficha['partes'])
    pesos = {}
    for nome, t in ficha['tensores'].items():
        camada, _, resto = nome.rpartition('.')
        destino = (f'model.layers.{camada}.' if camada else '') + NOMES[resto] + '.weight'
        n = int(np.prod(t['forma']))
        if 'escalas' not in t:
            pesos[destino] = torch.from_numpy(np.frombuffer(dados, '<f4', n, t['em']).copy())
            continue
        b = np.frombuffer(dados, np.uint8, n // 2, t['em']).reshape(-1, 16)
        q = np.concatenate([b & 15, b >> 4], 1).astype(np.float32) - 8
        e = np.frombuffer(dados, '<f2', n // 32, t['escalas']).astype(np.float32)
        pesos[destino] = torch.from_numpy((q * e[:, None]).reshape(t['forma']))
    return pesos


def main() -> None:
    pecas = PreTrainedTokenizerFast(tokenizer_file=f'{sys.argv[1]}/tokenizer.json')
    modelo = AutoModelForCausalLM.from_pretrained(sys.argv[1], dtype=torch.float32).eval()
    casos = [{'texto': t, 'ids': pecas(t).input_ids} for t in TEXTOS]
    for qual in ('original', 'compacto'):
        if qual == 'compacto':
            pesos = compactados()
            pesos['lm_head.weight'] = pesos['model.embed_tokens.weight']
            modelo.load_state_dict(pesos)
        for caso in casos:
            with torch.no_grad():
                notas = modelo(torch.tensor([caso['ids']])).logits[0, -1]
            notas[[0, 1]] = -torch.inf
            notas[N_PECAS :] = -torch.inf
            melhores = notas.softmax(-1).topk(10)
            caso[qual] = [[i, round(p, 5)] for i, p in zip(melhores.indices.tolist(), melhores.values.tolist())]
    (AQUI / 'original.json').write_text(json.dumps(casos, ensure_ascii=False, separators=(',', ':')))


main()
