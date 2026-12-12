# Schema do bloco `hub:`

O Synkra Hub lê os arquivos de memória (`memory/projects/*.md` + `memory/MEMORY.md`)
como **fonte única da verdade**. A prosa em português fica intacta para leitura
humana; o que o parser consome é um **bloco YAML opcional cercado** embutido em
cada arquivo de projeto:

```
<!-- hub:start -->
status: active
progress: 60
owner: Alice
tags: [youtube, conteúdo]
links:
  - { label: "Canal de vídeos", url: "https://youtube.com/@example", type: youtube }
  - { label: "Doc roteiro", url: "https://docs.google.com/document/d/...", type: doc }
tasks:
  - { title: "SEO pack 6 idiomas", status: doing, due: 2026-06-20 }
  - { title: "Publicar blog multilíngue", status: todo }
  - { title: "Extrair o núcleo", status: done }
<!-- hub:end -->
```

O bloco pode ficar em **qualquer lugar** do arquivo (recomendado: logo após o
título). Tudo entre os marcadores é YAML puro.

## Campos

| Campo      | Tipo                              | Obrigatório | Default                | Notas |
|------------|-----------------------------------|-------------|------------------------|-------|
| `status`   | `active\|wip\|blocked\|done\|idea\|paused`| não         | `idea`                 | status inválido = erro de parse (falha alto). `paused` = pausado (ver abaixo) |
| `progress` | número `0–100` **ou** `auto`      | não         | `auto`                 | `auto` deriva do ratio `done/total` das tasks |
| `owner`    | string                            | não         | —                      | responsável |
| `tags`     | lista de strings                  | não         | `[]`                   | usadas no filtro/rail |
| `links`    | lista de `{label, url, type}`     | não         | `[]`                   | `url` obrigatório; `type` inferido da URL se ausente |
| `tasks`    | lista de `{title, status, due, sub}` | não         | `[]`                   | `title` obrigatório |
| `name`     | string                            | não         | título `#` do arquivo  | override do nome humano |
| `pai`      | id de projeto                     | não         | —                      | torna este projeto **subprojeto** do `pai` (EPIC 07 · 07.1) |
| `tipo`     | `negocio\|oficina\|software\|maquina` | não   | —                      | faixa da grade do Início; só projeto **raiz** (sem `pai`) |
| `rotulo`   | string                            | não         | `name`                 | nome curto do subprojeto/oficina nos cards (ex.: `GAMMA`) |
| `usada_por`| lista de ids                      | não         | —                      | só `tipo: oficina`: os negócios que a usam |
| `pausado_desde` | data `YYYY-MM-DD`            | não         | —                      | só `status: paused` |
| `doc_retomada`  | string (caminho)             | não         | —                      | só `status: paused`: o doc que diz como retomar |
| `fora_do_hub`   | `true` \| `false`             | não         | `false`                | `true` tira o arquivo do hub de vez (não entra na grade, não vira needs-hub, sem aviso); o arquivo de memória continua existindo |

`fora_do_hub: true` é a saída explícita para arquivo de memória que **não é** projeto do hub (ex.: um arquivo pessoal): o `npm run sync` pula o arquivo e o resumo mostra «N fora do hub». Só aceita booleano; outro tipo falha alto com `arquivo:linha`.

### `links[].type`
`youtube · doc · sheet · form · drive · ac · site · repo · other`
Se omitido, o parser **infere** pela URL (`youtube.com`→youtube, `docs.google.com/document`→doc,
`/spreadsheets`→sheet, `forms.gle`→form, `drive.google.com`→drive, `activehosted`→ac,
`github.com`→repo, demais `http`→site) e emite um warning não-fatal.

### `tasks[].status`
`todo · doing · done · blocked` — mapeiam direto às colunas do Kanban.
Status inválido vira `todo` (warning, não-fatal).

### `tasks[].due`
Data ISO `YYYY-MM-DD`. Formato não-ISO é ignorado com warning.

### `tasks[].sub`
Rótulo de um **subprojeto lógico** (sem arquivo de memória próprio) a que a task pertence — ex.:
`{ title: "…", status: todo, sub: "Produto 2" }` dentro do bloco do projeto. No detalhe do projeto as tasks
com o mesmo `sub` formam uma seção própria («Produto 2»); as sem `sub` ficam em «Próprias». Texto livre.

## Hierarquia: `pai`, `tipo`, `usada_por` (EPIC 07 · 07.1, Opção 2 «Negócios + Oficina»)
O agrupamento vive **só no bloco `hub:`** — os arquivos de memória continuam separados.

```
# memory/projects/demo_filho.md
pai: demo-raiz             # subprojeto de demo-raiz (id = nome do arquivo, "_" vira "-")
rotulo: "FILHO"

# memory/projects/demo_raiz.md             # a raiz do negócio
tipo: negocio

# memory/projects/narracao.md              # ferramenta usada por 2+ negócios
tipo: oficina
usada_por: [projeto-a, projeto-b]
```

- **Grade do Início**: só projetos **raiz** (sem `pai`), em faixas por `tipo`: `negocio` + `oficina` («3 negócios + Oficina»),
  `software` («Softwares paralelos»), `maquina` («Máquina»); raiz sem `tipo` cai em «Sem tipo» (sinal para classificar);
  `status: paused` vai para a prateleira «Pausados (N)», recolhida, qualquer que seja o `tipo`.
- **Card do pai** soma as tasks abertas dos subprojetos não pausados e mostra «N subprojetos». Uma task tem **um** dono
  (o arquivo onde está escrita): nunca é contada duas vezes. Card de negócio mostra «usa: …» (as oficinas que o listam em
  `usada_por`); card de oficina mostra «usada por: …».
- **Detalhe do pai**: seção «Subprojetos» (card clicável por filho) e tasks agrupadas: «Próprias», uma seção por `sub`, uma por filho.
- **Regra de entrada da oficina**: só o que 2+ negócios ativos usam.
- **Validação (erro, falha alto com `arquivo:linha`)**: `pai` precisa existir · nada é pai de si mesmo · sem ciclo ·
  **1 nível só** (filho de filho é erro: aponte direto para a raiz) · `tipo` ∈ {negocio, oficina, software, maquina} ·
  cada id de `usada_por` precisa existir. **Warning**: `usada_por` fora de `tipo: oficina`; `tipo` em subprojeto (ignorado).
- Cmd-K, Busca e Links acham o subprojeto pelo nome dele (`name`/`rotulo`) **e** pelo do pai.

## Pausado (EPIC 07 · 07.2)
`status: paused` (+ `pausado_desde`, `doc_retomada`). Projeto pausado fica **fora** do board, de «Tasks atrasadas», de
«Próximas ações», do progresso geral e das contagens do Início; aparece só na prateleira «Pausados (N)» (e em `/?status=paused`).
As tasks dele continuam no bloco (nada é apagado) e a busca (Cmd-K) ainda as acha.

**Aviso de divergência** — `npm run sync` compara `loops/_global.yaml › modos` com o `status` do bloco e põe um
warning no card (nada falha) quando divergem, nos dois sentidos: loop `pausado` com bloco ≠ `paused`, ou bloco `paused`
com o loop em `observar`/`autonomo`. A fonte única continua sendo o bloco. A correspondência loop → projeto
(`artigos` → `demo-artigos`, `tarefas` → `demo-tarefas`) mora em `LOOP_PARA_PROJETO` (`tools/parse.ts`; o
`autopilot/pendencias.py › PROJETOS` faz a mesma ligação para os títulos do `PENDENCIAS.md`); um teste lê o `_global.yaml` real e
falha se um loop novo ficar sem entrada.

## Erros vs warnings
- **Erro (falha alto, `arquivo:linha`):** YAML malformado, `status` de projeto
  inválido, link sem `url`, task sem `title`, `tipo` inválido, `pai`/`usada_por`
  inexistente, ciclo ou filho de filho.
- **Warning (não-fatal):** link sem `type` (inferido), task com `status`/`due`
  inválido, arquivo sem bloco `hub:` (vira projeto `needs-hub`), `usada_por` fora de
  oficina, `paused` sem `doc_retomada`, divergência de pausa com o autopilot.

## Fallback gracioso
Arquivo **sem** bloco `hub:` ainda aparece no hub, marcado `needs-hub`, com nome e
descrição derivados da prosa. Nada some — o bloco é progressive enhancement.

## Contrato de saída
O parser emite `src/data/hub-data.json` conforme os tipos em
[`src/lib/types.ts`](../src/lib/types.ts) (`HubData`). Regenerar com `npm run sync`. `schemaVersion: 2` (EPIC 07: `pai`/`tipo`/`filhos`, `paused`, `task.sub`, `link.paiName`).

## No site da nuvem (Épicos 08 a 10)
O bloco `hub:` não ganhou campo novo. O que mudou é **como o contrato chega ao site** e **o que o campo `owner` quer dizer**.

- **`owner` é só um texto** (o responsável pelo projeto). Ele **não** decide quem recebe pendência. «De quem é» uma etapa do
  autopilot vem do registro (`loops/*.yaml`) mais a troca de dono da tabela `donos`: o **dono efetivo**, descrito em
  `autopilot/pessoas.py`. Mudar `owner` no bloco não move nenhuma
  pendência de lista.
- **No site (build `VITE_MODO=nuvem`) o `hub-data.json` não entra no pacote** (o site é público até o login). O PC sobe o
  mesmo conteúdo na chave `/api/data` do `snapshot`, e o site o lê depois do login.
- **Tudo o que o PC sobe passa por uma saída única que tira segredo e URL.** Por isso, na nuvem, um título de task que tinha
  endereço ou segredo chega com «‹link›» ou «‹oculto›» no lugar. O PC marca essas tasks com **`tasks[].tituloAlterado: true`**
  (campo só da nuvem, em `src/lib/types.ts`; não existe no bloco `hub:` nem no `hub-data.json` local), e o site as mostra
  como «só no PC», sem edição.
- **Os endereços (`links[].url`) não vão no `snapshot`:** moram na tabela `links` do Supabase, que só os dois logins leem.
  Caminho de arquivo do PC, `localhost`, rede interna e URL com segredo ficam «só no PC».
- **A edição pelo site é por pedido ao PC:** o site não escreve no bloco `hub:` nem em `memory/`. Mudar o status ou a data
  de uma task, apagar uma task, acrescentar task ou link e mudar o progresso (`hub` › `task_patch` · `task_remove` ·
  `task_add` · `link_add` · `progress_set`, ver `docs/nuvem/08-comandos.md`) são **pedidos** que o PC executa com o
  mesmo código do write-back local, em até uns 20 s. Task com `tituloAlterado` não se edita pelo site.
- **`schemaVersion` segue `2`.**
