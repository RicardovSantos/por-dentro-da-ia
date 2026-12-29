# Por dentro da IA

Página que mostra uma IA de verdade escrevendo, palavra por palavra: o que ela lê, os neurônios que acendem em cada camada, a nota das 32.000 peças do vocabulário e o sorteio da próxima. Serve para aprender e para dar aula.

O modelo é o [Tucano 160M](https://huggingface.co/cnmoro/Tucano-160m-Portuguese-Instruct-v2), em português, com 162 milhões de pesos e licença Apache 2.0. Ele roda inteiro no navegador, sem servidor e sem chave.

## Abrir

```sh
python -m http.server 8000   # e abra http://localhost:8000
```

Ou com Docker, igual ao que vai para o ar:

```sh
docker build -t por-dentro-da-ia . && docker run -p 8000:80 por-dentro-da-ia
```

Os pesos (91 MB) já estão em `modelo/`. Para refazê-los a partir do original: `pip install torch safetensors numpy` e `python ferramentas/converter.py`.

## Arquivos

| Arquivo          | O que faz                                                    |
| ---------------- | ------------------------------------------------------------ |
| `ia.js`          | O modelo: corta o texto, passa pelas 12 camadas, dá as notas |
| `nucleo.js`      | A multiplicação de pesos em WebAssembly, feita de `nucleo.c` |
| `trabalhador.js` | Roda a IA fora da tela, para a animação não travar           |
| `cerebro.js`     | O desenho dos 36.864 neurônios                               |
| `app.js`         | As etapas, os controles e os testes da aula                  |
| `trilha.js`      | Lê e grava as respostas de exemplo em `gravacoes/`           |

## Conferir

`node ferramentas/conferir.mjs` compara a IA da página com o PyTorch. Com os mesmos pesos de 4 bits, a diferença nas chances fica abaixo de 0,1 ponto percentual. Em relação ao modelo sem compactar, as chances mudam bem mais, em um dos casos 21 pontos.

Depois de mudar `ia.js` ou os pesos, rode também `node ferramentas/gravar.mjs`, que refaz os exemplos.
