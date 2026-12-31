# Por dentro da IA

**[Abra no navegador](https://por-dentro-da-ia.desenvolvedor.uk)**, sem instalar nada.

![A IA escolhendo a próxima palavra: a rede no meio e as chances de cada palavra à direita](imagens/tela.jpg)

Página que mostra uma IA de verdade escrevendo, palavra por palavra: o que ela lê, os neurônios que acendem em cada camada, a nota das 49.152 peças do vocabulário e a escolha da próxima. Serve para aprender e para dar aula.

O modelo é o [Tucano 2 de 0,5B](https://huggingface.co/Polygl0t/Tucano2-qwen-0.5B-Instruct), em português, com 490 milhões de pesos e licença Apache 2.0. Ele roda inteiro no navegador, sem servidor e sem chave.

## Rodar no seu computador

1. Baixe o projeto: botão verde **Code**, depois **Download ZIP** (uns 280 MB), e descompacte. Ou use `git clone https://github.com/RicardovSantos/por-dentro-da-ia`.
2. Abra um terminal dentro da pasta e ligue um servidor local, com o que você já tiver instalado:

   ```sh
   npx serve                     # com Node.js
   python -m http.server 8000    # com Python
   docker build -t por-dentro-da-ia . && docker run -p 8000:80 por-dentro-da-ia
   ```

3. Abra no navegador o endereço que aparecer (com Python ou Docker, `http://localhost:8000`).

Abrir o `index.html` com dois cliques não funciona: o navegador só carrega a IA por um endereço `http`.

Quem liga a IA fica com os pesos guardados no navegador, para não baixar de novo. O botão **Apagar a IA**, no topo da página, tira tudo.

Os pesos (276 MB) já estão em `modelo/`. Para refazê-los a partir do original: `pip install torch safetensors numpy` e `python ferramentas/converter.py`.

## Arquivos

| Arquivo          | O que faz                                                    |
| ---------------- | ------------------------------------------------------------ |
| `ia.js`          | O modelo: corta o texto, passa pelas 28 camadas, dá as notas |
| `nucleo.js`      | A multiplicação de pesos em WebAssembly, feita de `nucleo.c` |
| `trabalhador.js` | Roda a IA fora da tela, para a animação não travar           |
| `cerebro.js`     | O desenho dos 86.016 neurônios                               |
| `app.js`         | As etapas, os controles e os testes da aula                  |
| `trilha.js`      | Lê e grava as respostas de exemplo em `gravacoes/`           |

## Conferir

`node ferramentas/conferir.mjs` compara a IA da página com o PyTorch. Com os mesmos pesos de 4 bits, a diferença nas chances fica abaixo de 0,1 ponto percentual. Em relação ao modelo sem compactar, as chances mudam bem mais, em um dos casos 24 pontos.

Depois de mudar `ia.js` ou os pesos, rode também `node ferramentas/gravar.mjs`, que refaz os exemplos.

## Limites

A IA é pequena. Ela acerta muita pergunta simples, mas inventa nomes, datas e pessoas com a mesma firmeza. Ela serve para mostrar como o mecanismo funciona, não para responder dúvidas. A pergunta e a resposta não saem do seu aparelho.

## Licença

O código é MIT (`LICENSE`). O modelo é o Tucano 2, do projeto Polygl0t, sob Apache 2.0, aqui em versão compactada (`modelo/LEIA-ME.md` e `modelo/LICENSE`).
