"""Baixa o modelo Tucano 2 em português e grava em `modelo/` a versão compacta que a página usa.

Uso: pip install torch safetensors numpy && python ferramentas/converter.py [pasta-do-modelo-original]

Cada peso vira um número de 4 bits (de -8 a 7). A cada 32 pesos vai junto uma escala, que devolve o tamanho certo deles.
"""

import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
import torch
from safetensors import safe_open

ORIGEM = 'Polygl0t/Tucano2-qwen-0.5B-Instruct'
AQUI = Path(__file__).resolve().parent.parent
SAIDA = AQUI / 'modelo'
GRUPO = 32
PEDACO = 16 * 1024 * 1024


def pasta_original() -> Path:
    if len(sys.argv) > 1:
        return Path(sys.argv[1])
    pasta = AQUI / 'original'
    pasta.mkdir(exist_ok=True)
    for nome in ('config.json', 'tokenizer.json', 'model.safetensors'):
        if not (pasta / nome).exists():
            print('baixando', nome)
            urllib.request.urlretrieve(f'https://huggingface.co/{ORIGEM}/resolve/main/{nome}', pasta / nome)
    return pasta


def compactar(w: torch.Tensor) -> tuple[bytes, bytes]:
    """Escolhe, para cada grupo de 32, a escala que menos estraga os pesos."""
    g = w.reshape(-1, GRUPO)
    maior = g.gather(1, g.abs().argmax(1, keepdim=True))
    melhor_erro = torch.full((len(g), 1), float('inf'))
    melhor = torch.zeros((len(g), 1))
    for divisor in np.linspace(-9.5, -6, 15):
        e = maior / divisor
        q = torch.where(e == 0, 0, g / e).round().clamp(-8, 7)
        e = torch.where((q * q).sum(1, keepdim=True) > 0, (g * q).sum(1, keepdim=True) / (q * q).sum(1, keepdim=True), e)
        erro = ((q * e - g) ** 2).sum(1, keepdim=True)
        troca = erro < melhor_erro
        melhor_erro = torch.where(troca, erro, melhor_erro)
        melhor = torch.where(troca, e, melhor)
    escala = melhor.numpy().astype(np.float16)
    real = torch.from_numpy(escala.astype(np.float32))
    q = (torch.where(real == 0, 0, g / real).round().clamp(-8, 7) + 8).numpy().astype(np.uint8)
    # Os 16 primeiros pesos do grupo ficam na metade baixa de cada byte e os 16 últimos na alta.
    return (q[:, :16] | (q[:, 16:] << 4)).tobytes(), escala.tobytes()


def descompactar(dados: bytes, t: dict) -> torch.Tensor:
    n = int(np.prod(t['forma']))
    b = np.frombuffer(dados, np.uint8, n // 2, t['em']).reshape(-1, 16)
    q = np.concatenate([b & 15, b >> 4], 1).astype(np.float32) - 8
    escalas = np.frombuffer(dados, '<f2', n // GRUPO, t['escalas']).astype(np.float32)
    return torch.from_numpy((q * escalas[:, None]).reshape(t['forma']))


def medir_neuronios(dados: bytes, tensores: dict, camadas: int, reais: int) -> None:
    """O tamanho de cada neurônio e as peças que ele mais empurra no placar, com os mesmos pesos que a página usa."""
    norma = torch.from_numpy(np.frombuffer(dados, '<f4', tensores['norma']['forma'][0], tensores['norma']['em']).copy())
    # Só as peças que são texto: as duas primeiras e as do fim da lista são marcas internas.
    saida = descompactar(dados, tensores['entrada'])[:reais] * norma
    saida -= saida.mean(0)
    saida[:2] = 0
    tamanhos, empurra = [], []
    for c in range(camadas):
        desce = descompactar(dados, tensores[f'{c}.desce'])
        tamanhos.append(desce.norm(dim=0).numpy())
        efeito = saida @ desce
        empurra.append(torch.cat([efeito.topk(4, 0).indices, (-efeito).topk(4, 0).indices]).T.numpy().astype('<u2'))
    neuronios = {'tamanhos': [float(f'{x:.5g}') for x in np.concatenate(tamanhos)]}
    (SAIDA / 'neuronios.json').write_text(json.dumps(neuronios, separators=(',', ':')))
    # À parte, porque só é preciso quando alguém abre um neurônio.
    (SAIDA / 'empurra.bin').write_bytes(np.concatenate(empurra).tobytes())


def main() -> None:
    original = pasta_original()
    SAIDA.mkdir(exist_ok=True)
    for velho in SAIDA.glob('pesos-*.bin'):
        velho.unlink()
    config = json.loads((original / 'config.json').read_text())
    camadas = config['num_hidden_layers']
    f = safe_open(original / 'model.safetensors', 'pt')
    ler = lambda nome: f.get_tensor(nome).float()

    nomes = []
    for c in range(camadas):
        base = f'model.layers.{c}.'
        nomes += [
            (f'{c}.norma1', base + 'input_layernorm.weight'),
            (f'{c}.q', base + 'self_attn.q_proj.weight'),
            (f'{c}.k', base + 'self_attn.k_proj.weight'),
            (f'{c}.v', base + 'self_attn.v_proj.weight'),
            (f'{c}.o', base + 'self_attn.o_proj.weight'),
            (f'{c}.normaq', base + 'self_attn.q_norm.weight'),
            (f'{c}.normak', base + 'self_attn.k_norm.weight'),
            (f'{c}.norma2', base + 'post_attention_layernorm.weight'),
            (f'{c}.porta', base + 'mlp.gate_proj.weight'),
            (f'{c}.sobe', base + 'mlp.up_proj.weight'),
            (f'{c}.desce', base + 'mlp.down_proj.weight'),
        ]
    # A mesma tabela traduz peça em números na entrada e números em nota na saída.
    assert config['tie_word_embeddings']
    nomes += [('norma', 'model.norm.weight'), ('entrada', 'model.embed_tokens.weight')]

    dados = bytearray()
    tensores = {}
    pesos = 0
    for nome, de in nomes:
        w = ler(de)
        pesos += w.numel()
        dados += bytes(-len(dados) % 16)
        if w.ndim == 1:
            tensores[nome] = {'forma': list(w.shape), 'em': len(dados)}
            dados += w.numpy().astype('<f4').tobytes()
        else:
            q, e = compactar(w)
            tensores[nome] = {'forma': list(w.shape), 'em': len(dados), 'escalas': len(dados) + len(q)}
            dados += q + e
    partes = []
    for i in range(0, len(dados), PEDACO):
        parte = f'pesos-{len(partes):02d}.bin'
        (SAIDA / parte).write_bytes(dados[i : i + PEDACO])
        partes.append(parte)

    t = json.loads((original / 'tokenizer.json').read_text())['model']
    pecas = [p for p, _ in sorted(t['vocab'].items(), key=lambda x: x[1])]
    # A ordem das junções é a ordem das peças prontas e, entre os jeitos de montar a mesma, o de começo mais longo.
    # Com isso a página não precisa da lista de junções.
    juncoes = [m if isinstance(m, list) else m.split(' ') for m in t['merges']]
    ordem = [(t['vocab'][a + b], -len(a)) for a, b in juncoes]
    assert ordem == sorted(ordem)
    (SAIDA / 'pecas.json').write_text(json.dumps(pecas, ensure_ascii=False, separators=(',', ':')))
    medir_neuronios(bytes(dados), tensores, camadas, len(pecas))

    parametros = config.get('rope_parameters') or config
    ficha = {
        'origem': ORIGEM,
        'licenca': 'Apache-2.0',
        'pesos': pesos,
        'camadas': camadas,
        'largura': config['hidden_size'],
        'cabecas': config['num_attention_heads'],
        'guardadas': config['num_key_value_heads'],
        'cabeca': config['head_dim'],
        'neuronios': config['intermediate_size'],
        'pecas': config['vocab_size'],
        'eps': config['rms_norm_eps'],
        'teta': parametros['rope_theta'],
        'fim': config['eos_token_id'],
        'grupo': GRUPO,
        'bytes': len(dados),
        'partes': partes,
        'tensores': tensores,
    }
    (SAIDA / 'ficha.json').write_text(json.dumps(ficha, separators=(',', ':')))
    print(f'{pesos:,} pesos em {len(dados) / 1e6:.1f} MB, {len(partes)} partes')


main()
