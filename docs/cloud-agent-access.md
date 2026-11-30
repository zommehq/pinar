# Chaves de API do Pinar Cloud

O Cloud oferece chaves pessoais para contas Pro. A mesma chave funciona para clientes MCP e desenvolvedores na API REST, com escopos definidos. Ela permite ler links Markdown privados e executar operações autorizadas pelo MCP. O servidor local não emite essas chaves: o endpoint MCP local (`http://127.0.0.1:<port>/api/mcp`) é servido em loopback, sem login nem chave de API, e origens de navegador hostis continuam sendo negadas.

No endpoint local, o modo de código é o padrão. O catálogo MCP lista apenas `pinar.search` e `pinar.execute`. A busca inclui APIs de leitura e escrita, e o script usa os nomes retornados em `scriptName`. Cada execução permite até 50 tentativas de escrita e retorna `write_limit` ao ultrapassar esse limite. As escritas são imediatas e não transacionais. O campo `writes` conta as que tiveram êxito até a resposta. Defina `PINAR_MCP_CODE_MODE=off` no ambiente do servidor local para restaurar o [catálogo clássico](../README.md#local-mcp-tools).

Crie uma chave em **Configurações → Chaves de API**. A chave é exibida uma única vez. Guarde-a no gerenciador de credenciais do cliente; não a cole no prompt, em URLs, em arquivos do repositório ou em logs. A tela permite revogar a chave e mostra seus escopos, recurso, chave de origem quando houver, expiração e último uso, além do histórico de criação e revogação.

Escolha **Sem validade** ou **Data**. O seletor de data aceita qualquer dia futuro, sem teto de 90 dias; a chave vence no fim do dia local escolhido. A lista mostra **Sem validade** para chaves sem expiração.

Na criação por `POST /api/agent-keys`, `expiresAt` é obrigatório: envie `null` explicitamente para criar uma chave sem validade, ou uma data ISO futura para definir a expiração. Campo ausente, passado, data inválida e a string reservada `9999-12-31T23:59:59.999Z` retornam `400`. Criação, listagem REST e `pinar.key_scope` devolvem `expiresAt: null` para chaves sem validade. Internamente, o sentinela ocupa a coluna `expires_at`, sem migração; ele não deve ser enviado como uma data pelo cliente.

## Escopos e administração

Os escopos seguem `recurso:ação`: `read` para ler e `write` para alterar. Cada recurso tem as duas ações:

| Recurso | Escopos |
| --- | --- |
| Projetos | `projects:read`, `projects:write` |
| Coleções | `collections:read`, `collections:write` |
| Lotes | `batches:read`, `batches:write` |
| Sessões | `sessions:read`, `sessions:write` |
| Pins | `pins:read`, `pins:write` |
| Comentários | `comments:read`, `comments:write` |
| Compartilhamentos | `shares:read`, `shares:write` |
| Colaboradores | `collaborators:read`, `collaborators:write` |
| Preferências | `preferences:read`, `preferences:write` |
| Chaves de API | `api_keys:read`, `api_keys:write` |

Na tela, **Leitura** reúne os seis escopos de leitura de conteúdo (projetos, coleções, lotes, sessões, pins e comentários); **Gerenciar conteúdo** acrescenta os seis de alteração de conteúdo; **Completo** inclui todo o catálogo exceto `api_keys:write`; **Personalizado** permite escolher cada escopo. Marcar Alterar marca Ler; desmarcar Ler desmarca Alterar. Somente Personalizado oferece `api_keys:write`, com aviso sobre a criação e revogação de chaves filhas pelo MCP.

Uma chave pode abranger a conta ou um projeto, coleção, sessão ou lote. Chaves de recurso aceitam somente escopos de leitura de conteúdo; a tela as mantém em Leitura. Compartilhamentos, colaboradores, preferências e administração de chaves exigem chave de conta.

Chaves antigas mantêm o acesso pelo mapeamento legado: `read` recebe leitura de conteúdo; `manage`, leitura e alteração de conteúdo; `share`, somente `shares:write`; `full`, leitura e alteração de conteúdo mais `shares:write`. Essas permissões são compatibilidade para clientes antigos, não opções da tela atual.

### API REST de administração

Estas rotas exigem a sessão web do dono (cookie de login); uma chave de API em `Authorization: Bearer` não as autoriza. `POST` e `DELETE` também exigem o header `Origin` igual ao do Pinar Cloud. Para administrar chaves por um agente, use as ferramentas MCP do toolset `api_keys`.

- `POST /api/agent-keys`: envie `{name, expiresAt, resourceType, resourceId, scopes}`. `scopes` deve conter ao menos um id válido do catálogo; para recurso, somente leitura de conteúdo. Clientes antigos ainda podem enviar `permission`.
- `GET /api/agent-keys`: retorna `{ok, keys}`, com `scopes` e `parentKeyId` em cada chave. `parentKeyId: null` identifica uma chave sem emissora (criada na tela, pelo REST ou antes das chaves filhas); uma string identifica a chave que a criou pelo MCP.
- `GET /api/agent-keys/audit?limit=20&cursor=<opaco>`: retorna `{ok, events, nextCursor}`. Eventos têm `{id, keyId, parentKeyId, action, createdAt}`; `action` é somente `created` ou `revoked`. Reenvie `nextCursor` para a próxima página; `null` indica o fim.

A lista identifica a chave de origem das filhas e o histórico permite carregar mais eventos. O segredo é devolvido uma única vez; listagens e auditoria não o recuperam.

Chaves novas usam o prefixo `pinar_ak_` seguido de 43 caracteres base64url. Chaves existentes com prefixo `pak_` e 43 caracteres base64url continuam válidas.

Cada solicitação reavalia a assinatura Pro, a expiração e revogação da chave e as permissões atuais sobre o recurso. Uma chave revogada não recorre à sessão do navegador.

Para ler um link privado como `https://pinar.dev/v/<captureId>.md`, envie `Authorization: Bearer <chave>` na solicitação HTTPS. O mesmo vale para Markdown de projeto, coleção e lote e para imagens privadas. Os links copiados continuam sem segredo embutido.

## Endpoint MCP

Clientes MCP com suporte a um endpoint HTTP e headers configuráveis podem usar `https://pinar.dev/api/mcp` com o mesmo header `Authorization`. O servidor roda o mesmo servidor MCP TanStack do helper local, com as seguintes regras de transporte:

- somente `POST` é aceito (`GET`/`DELETE` respondem `405` com `Allow: POST`);
- o corpo deve ser `application/json` (outro `Content-Type` responde `415`);
- lotes JSON-RPC (array de mensagens) respondem `400`;
- todas as respostas levam `Cache-Control: private, no-store`.

No protocolo legado `2025-11-25`, o handshake é obrigatório: `tools/list` ou `tools/call` enviados sem `initialize` anterior respondem `400` (`Server not initialized`), e o `Accept` deve incluir os dois tipos `application/json` e `text/event-stream` (somente `application/json` responde `406`). O cliente preserva o header `mcp-session-id` retornado pelo `initialize` e o reenvia nas chamadas seguintes. No protocolo moderno `2026-07-28` não há `initialize` nem `mcp-session-id`: o cliente usa `server/discover` (header `mcp-method`) e as chamadas seguem sem sessão legada.

No Cloud, a sessão do legado `2025-11-25` não depende do processo: o `mcp-session-id` devolvido é um token opaco, que qualquer processo aceita. O token fica amarrado à chave que o criou e não tem expiração própria, porque cada pedido já reavalia a chave. Outra chave ou um id inválido recebem `404` (`Session not found`), e o cliente deve refazer o `initialize`. Isso foi verificado em testes com instâncias separadas do módulo; a verificação em produção ainda não foi feita.

O servidor atende duas gerações do protocolo, negociadas pelo header `mcp-protocol-version`: `2025-11-25` (legado; modo padrão do SDK `@modelcontextprotocol/client` 2.2.0) e `2026-07-28` (moderno; pedido pela `versionNegotiation` do cliente, em modo `auto` ou fixado na revisão). Chamadas no modo moderno não dependem da sessão legada:

```ts
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = new URL("https://pinar.dev/api/mcp");

// Legado 2025-11-25 (padrão do SDK 2.2.0)
const legacy = new Client({ name: "agente", version: "1.0.0" }, { capabilities: {} });
await legacy.connect(new StreamableHTTPClientTransport(url));

// Moderno 2026-07-28 (configuração verificada com o SDK)
const modern = new Client({ name: "agente", version: "1.0.0" }, {
  capabilities: {},
  versionNegotiation: { mode: "auto" }, // ou { mode: { pin: "2026-07-28" } }
});
await modern.connect(new StreamableHTTPClientTransport(url));
```

Exemplo de handshake legado (`2025-11-25`) com `curl` (exemplo de configuração — os valores de status abaixo foram verificados em fixtures isoladas e com o helper compilado localmente):

```sh
# 1) initialize (legado) — capture o header mcp-session-id da resposta
curl -sS -D - https://pinar.dev/api/mcp \
  -H "Authorization: Bearer ${PINAR_AGENT_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'

# 2) tools/list com o mcp-session-id do passo 1
curl -sS https://pinar.dev/api/mcp \
  -H "Authorization: Bearer ${PINAR_AGENT_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "mcp-session-id: ${MCP_SESSION_ID}" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Carregue a chave apenas no gerenciador de credenciais (aqui, variável de ambiente) e refira-a pelo nome; não cole o valor da chave em comandos, arquivos do repositório ou logs.

Notas para desenvolvedores (transporte legado): o corpo da requisição tem teto de 256 KiB (acima disso, `413`) e o resultado de uma ferramenta tem teto de 1 MiB (acima disso, o envelope devolve um erro limitado: `Tool result is too large; narrow the request or query individual sessions`). Cada processo do Cloud guarda em memória a sua própria sessão local e a varre de forma preguiçosa cerca de 30 minutos após o último uso. A varredura roda somente quando chega a próxima requisição, e o pedido seguinte com o mesmo token reabre a sessão sem o cliente perceber. `DELETE` responde `405`, então o cliente não consegue encerrar a sessão explicitamente. No helper local, que roda em um único processo, o id continua sendo o da sessão em memória: ela não sobrevive a um reinício, e o cliente refaz o `initialize` ao receber `404`. Chamadas legadas concorrentes na mesma sessão podem rodar contra o contexto de handlers da requisição mais recente (não há isolamento por chamada dentro de uma sessão legada); quando o isolamento importar, prefira o protocolo moderno `2026-07-28`, serialize as chamadas legadas ou use uma conexão separada por sessão. O comportamento entre processos foi provado em testes com instâncias separadas do módulo, não no Cloud ao vivo; nenhuma verificação remota/em produção (nem deploy) foi autorizada para esta documentação.

## Ferramentas (49)

As 49 ferramentas usam o prefixo `pinar.`. Listagens de conteúdo aceitam `limit` (1–100, padrão 100) e `offset` (0–10000, padrão 0) e devolvem metadados sem screenshots nem conteúdo dos pins; Markdown devolve o texto armazenado, com teto agregado (máx. 200 sessões ou 512 KiB de pins por agregado — acima disso, leia sessão por sessão). Identificadores de recurso têm no máximo 128 caracteres e aceitam apenas `[A-Za-z0-9_-]` — exceto `pinId`, que aceita também o formato legado `<sessionId>:p<n>` devolvido por `list_pins` em sessões antigas (os demais ids permanecem estritos); nomes de projeto/coleção/lote têm no máximo 200; `query`, campos de `locator` e destinos livres têm no máximo 256; corpos de comentário e título/descrição da página têm no máximo 2000.

| Recurso | Ferramenta | Parâmetros | Devolve | Escopos exigidos e limite de recurso |
| --- | --- | --- | --- | --- |
| Chave | `pinar.key_scope` | — | `{id, expiresAt, scopes, permission, resourceType, resourceId}` da chave (`expiresAt: null` sem validade) | qualquer chave válida |
| Projeto | `pinar.list_projects` | `limit?`, `offset?` | `{projects, limit, offset}` | `projects:read`; lista apenas o visível ao escopo |
| Projeto | `pinar.get_project_markdown` | `projectId` | Markdown do projeto | `projects:read`, `collections:read`, `sessions:read`, `pins:read`; escopo cobre o projeto |
| Projeto | `pinar.create_project` | `name` | `{project}` | `projects:write`; escopo da conta |
| Projeto | `pinar.rename_project` | `projectId`, `name` | `{project}` | `projects:write`; escopo da conta |
| Projeto | `pinar.reorder_projects` | `ids` (máx. 100) | `{projects}`; listas parciais são aceitas — a completude é responsabilidade do chamador | `projects:write`; escopo da conta |
| Projeto | `pinar.delete_project` | `projectId` | `{ok, projectId}`; coleções do projeto são removidas (incluindo os colaboradores/convites de cada coleção) e as sessões migram para o destino padrão | `projects:write`; escopo da conta; o projeto pessoal protegido é rejeitado |
| Coleção | `pinar.list_collections` | `projectId`, `limit?`, `offset?` | `{collections, limit, offset}` | `collections:read`; escopo cobre o projeto e as coleções |
| Coleção | `pinar.get_collection_markdown` | `collectionId` | Markdown da coleção | `collections:read`, `sessions:read`, `pins:read`; escopo cobre a coleção |
| Coleção | `pinar.create_collection` | `projectId`, `name`, `parentId?` | `{collection}`; pai omitido ou `null` coloca na raiz | `collections:write`; escopo da conta |
| Coleção | `pinar.rename_collection` | `collectionId`, `name` | `{collection}` | `collections:write`; escopo da conta |
| Coleção | `pinar.reorder_collections` | `projectId`, `items` (`{id, parentId: string \| null}`, máx. 100) | `{collections}`; a hierarquia completa do projeto é verificada pelo servidor | `collections:write`; escopo da conta; mantém o Inbox protegido na raiz |
| Coleção | `pinar.delete_collection` | `collectionId` | `{ok, collectionId}`; filhas são promovidas, as sessões migram para o destino padrão e os colaboradores/convites da coleção são removidos | `collections:write`; escopo da conta; o Inbox protegido é rejeitado |
| Lote | `pinar.list_batches` | `limit?`, `offset?` | `{batches, limit, offset}` | `batches:read`; escopo da conta ou do lote |
| Lote | `pinar.get_batch_markdown` | `batchId` | Markdown de handoff do lote | `batches:read`, `sessions:read`, `pins:read`; escopo cobre o lote |
| Lote | `pinar.create_batch` | `label` | `{batch}` | `batches:write`; escopo da conta |
| Lote | `pinar.rename_batch` | `batchId`, `label` | `{batch}` | `batches:write`; escopo da conta |
| Lote | `pinar.finish_batch` | `batchId` | `{batch, ok}` (marcado como finalizado; sessões permanecem no lote) | `batches:write`; escopo da conta |
| Lote | `pinar.delete_batch` | `batchId` | `{ok, batchId}`; sessões permanecem, desvinculadas do lote | `batches:write`; escopo da conta |
| Sessão | `pinar.list_sessions` | `batchId?`, `collectionId?`, `query?` (≤256), `limit?`, `offset?` | `{sessions, limit, offset}` (resumos, sem conteúdo de pins) | `sessions:read`; escopo cobre o filtro |
| Sessão | `pinar.get_session_markdown` | `sessionId` | Markdown da sessão | `sessions:read`, `pins:read`; escopo cobre a sessão |
| Sessão | `pinar.create_session` | `page` (`title`, `url` obrigatórios; `description?`, até 2000 chars), `collectionId?`, `batchId?` | `{session}` (somente metadados; sem screenshot) | `sessions:write`; escopo da conta |
| Sessão | `pinar.update_session` | `sessionId`, `page?`, `reproduction?` (objeto versão 1: `steps[]` — passos válidos com `at` e `kind` click/input/key/navigate/scroll/wait e `locator`, `thumbnail`, `title`, `url`, `value` opcionais; passos inválidos são descartados e o excedente de 60 é truncado; `null` remove) | `{session}`; rejeitado (`reproduction is invalid`) se a versão não for 1 ou se nenhum passo for válido | `sessions:write`; escopo cobre a sessão |
| Sessão | `pinar.delete_session` | `sessionId` | `{ok, sessionId}`; remove a sessão, seus pins, comentários e revisões, e o arquivo do shot | `sessions:write`; escopo cobre a sessão |
| Sessão | `pinar.move_session` | `sessionId`, `collectionId` | `{session}` | `sessions:write`; escopo da conta |
| Sessão | `pinar.reorder_sessions` | `collectionId`, `ids` (máx. 100) | `{sessions}`; listas parciais são aceitas — a completude é responsabilidade do chamador | `sessions:write`; escopo da conta |
| Pin | `pinar.list_pins` | `sessionId`, `limit?`, `offset?` | `{pins, limit, offset}` (comentário, locator, status de revisão) | `pins:read`; escopo cobre a sessão |
| Pin | `pinar.get_pin` | `sessionId`, `pinId` | `{ok, pin}` | `pins:read`; escopo cobre a sessão |
| Pin | `pinar.create_pin` | `sessionId`, `comment`, `locator?` (`{cssSelector?, domPath?, innerText?}`, cada campo ≤256) | `{ok, pin, sessionId}` (sem screenshot nem geometria medida) | `pins:write`; escopo cobre a sessão |
| Pin | `pinar.delete_pin` | `sessionId`, `pinId` | `{ok, pinId, sessionId}` | `pins:write`; escopo cobre a sessão |
| Comentário | `pinar.list_pin_comments` | `sessionId`, `pinId` | `{comments, ok}` | `comments:read`; escopo cobre a sessão |
| Comentário | `pinar.add_pin_comment` | `sessionId`, `pinId`, `body` | `{comment, ok}`; o autor é derivado da chave e não pode ser falsificado | `comments:write`; escopo cobre a sessão |
| Comentário | `pinar.edit_pin_comment` | `sessionId`, `pinId`, `commentId`, `body` | `{comment, ok}`; só comentários criados pela própria chave | `comments:write`; escopo cobre a sessão |
| Comentário | `pinar.edit_pin_note` | `sessionId`, `pinId`, `comment` (≤2000) | `{ok, pin}`; substitui o texto da nota original do pin; id, número e posição do pin são preservados | `pins:write`; escopo cobre a sessão |
| Comentário | `pinar.delete_pin_comment` | `sessionId`, `pinId`, `commentId` | `{ok, commentId}`; só comentários criados pela própria chave | `comments:write`; escopo cobre a sessão |
| Revisão | `pinar.conclude_pin` | `sessionId`, `pinId` | `{ok, changed, review}`; a chave é registrada como agente | `pins:write`; escopo cobre a sessão |
| Revisão | `pinar.reopen_pin` | `sessionId`, `pinId` | `{ok, changed, review}`; a chave é registrada como agente | `pins:write`; escopo cobre a sessão |
| Compartilhamento | `pinar.publish_share` | `resourceType` (`project`/`collection`/`session`/`batch`), `resourceId`, `expiresAt?` (no futuro, no máximo 1 ano) | `{token, expiresAt, resourceType, resourceId}` | `shares:write`; escopo da conta; recurso próprio |
| Compartilhamento | `pinar.revoke_share` | `resourceType`, `resourceId` | `{ok, resourceType, resourceId}` | `shares:write`; escopo da conta; recurso próprio |
| Compartilhamento | `pinar.list_shares` | — | `{shares}` com metadados, inclusive revogados; sem tokens nem fragmentos | `shares:read`; conta |
| Preferências | `pinar.get_preferences` | — | preferências de entrega da conta | `preferences:read`; conta |
| Preferências | `pinar.update_preferences` | um ou mais campos de preferências | preferências atualizadas | `preferences:write`; conta |
| Chaves de API | `pinar.list_api_keys` | — | `{keys}` com metadados, sem segredos ou hashes | `api_keys:read`; conta |
| Chaves de API | `pinar.list_api_key_audit` | `limit?` (1–100, padrão 50), `cursor?` | `{events, nextCursor}`; criação e revogação | `api_keys:read`; conta |
| Chaves de API | `pinar.create_api_key` | `name`, `scopes`, `expiresAt`, `resourceType?`, `resourceId?` | `{key, metadata}`; segredo uma vez | `api_keys:write`; conta |
| Chaves de API | `pinar.revoke_api_key` | `id` | `{ok}`; revoga a chamadora ou uma filha direta | `api_keys:write`; conta |
| Colaboradores | `pinar.list_collaborators` | `collectionId` | `{collaborators}` ativos e pendentes, com e-mail e datas | `collaborators:read`; conta, coleção própria |
| Colaboradores | `pinar.invite_collaborator` | `collectionId`, `email` | `{collaborator}`; convite enviado por e-mail | `collaborators:write`; conta, coleção própria |
| Colaboradores | `pinar.revoke_collaborator` | `collectionId`, `collaboratorId` | `{ok}`; revoga acesso ou convite | `collaborators:write`; conta, coleção própria |

Regras de escopo: cada ferramenta exige todos os escopos indicados na tabela e verifica o limite de recurso separadamente. O limite pode cobrir a conta, o próprio recurso ou conteúdo contido (projeto→coleções e sessões, coleção→sessões, lote→sessões). Organização, compartilhamentos, colaboradores, preferências e administração de chaves exigem conta. Recursos fora do limite respondem como não encontrados. `write` não concede `read` automaticamente no contrato da API; a tela marca ambos ao selecionar Alterar.

As preferências disponíveis são `autoCaptureDestination`, `captureDestination`, `componentTarget`, `copyOnFinishBatch`, `copyViewerContent`, `handoffMode`, `includeScreenshot`, `includeViewer`, `language` e `voicePostProcessing`. `sensitiveQueryKeys` nunca é exposto nem aceito por essas ferramentas.

Uma filha criada pelo MCP recebe um subconjunto dos escopos da chamadora, nunca `api_keys:write`, e validade que não ultrapassa a da chamadora. Uma chamadora sem validade pode criar filha sem validade. Há no máximo cinco filhas ativas por chamadora, e a conta continua limitada a 20 chaves ativas, filhas incluídas. Revogar a chamadora revoga suas filhas; uma chave não pode revogar outras chaves sem esse vínculo. A auditoria de chaves registra somente criação e revogação.

Convites de colaboradores enviam e-mail e compartilham o limite de 20 convites por hora por conta entre a tela e o MCP. Só a pessoa convidada pode aceitar; não existe ferramenta MCP para aceitar em seu lugar.

## Seleção de ferramentas e erros

Use, por exemplo, `https://pinar.dev/api/mcp?toolsets=projects,sessions,pins`. Os toolsets são `core`, `projects`, `collections`, `batches`, `sessions`, `pins`, `comments`, `shares`, `collaborators`, `preferences` e `api_keys`. Sem o parâmetro, todas as ferramentas permitidas ficam disponíveis. Uma seleção sempre inclui `core` (`pinar.key_scope`). Para chamadas diretas, `tools/list` retorna a interseção entre os toolsets selecionados e os escopos da chave. Toolsets apenas restringem o catálogo, nunca ampliam o acesso. Um nome desconhecido ou mais de um parâmetro `toolsets` retorna HTTP `400` com `code: "VALIDATION"` e `key: "errors.mcp.toolsetUnknown"`.

Erros de execução de ferramenta usam `isError` e texto JSON `{code,key}` (por exemplo, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`, `CONFLICT` ou `RATE_LIMITED`). Há exceções: recusas do schema são texto simples, resultados grandes demais retornam mensagem textual, e autenticação ou limitação podem responder HTTP `401` ou `429` antes da execução. Em `429`, respeite `Retry-After`. Após `TIMEOUT` numa alteração, consulte o registro antes de repetir: a alteração ainda pode terminar.

## Modo de código no Pinar Cloud

Com `PINAR_MCP_CODE_MODE=on`, o endpoint externo lista apenas `pinar.search` e `pinar.execute` quando a chave tem APIs disponíveis. Use `pinar.search` para descobrir as leituras e escritas permitidas pelos escopos atuais da chave e pelos toolsets da URL. O catálogo devolve os nomes para uso no script e as declarações TypeScript. Para consultar o limite de acesso da chave, chame `pinar.keyScope({})` dentro de `pinar.execute`.

Envie a `pinar.execute` um corpo de função JavaScript assíncrona em `{ js }` (até 20.000 caracteres). Use `await pinar.<api>(args)` para ler ou escrever. Cada execução permite até 128 chamadas e, dentro desse total, até 50 chamadas de escrita. A 51ª escrita é recusada com `write_limit`. As escritas têm efeito imediato, sem transação, e as alterações concluídas permanecem mesmo se o script falhar. O teto conta tentativas encaminhadas ao host, inclusive as recusadas. O campo `writes` informa quantas chamadas de escrita foram concluídas com sucesso até a resposta. Quando o script falha, o resultado chega com `isError` e texto JSON `{status,code,message,hostCalls,writes}`: `status` é `error`, `code` nomeia a falha (`script_error`, `host_call_limit`, `write_limit` ou `UNAUTHORIZED`, entre outras), `message` é delimitado, `hostCalls` conta as chamadas ao host tentadas e `writes` conta as escritas concluídas antes da falha. O estouro do teto de chamadas responde com `host_call_limit` do mesmo modo que a 51ª escrita responde com `write_limit`.

A credencial e o plano da conta são revalidados a cada chamada interna. Se a chave expirar ou for revogada, inclusive por revogação da chave emissora, a próxima chamada é recusada com `UNAUTHORIZED`. Quando o protocolo devolve `TIMEOUT`, o resultado chega com `isError` e texto JSON `{code,key}`, sem esses contadores, e nenhuma nova chamada do script é despachada. Uma operação já despachada pode terminar.

As chamadas do script são registradas apenas nos logs do servidor, com `via="pinar.execute"` na linha de requisição e o nome interno da ferramenta, o resultado e a duração na linha de execução. O histórico de chaves continua registrando apenas criação e revogação.

## Assistente web

O assistente web consulta compartilhamentos, preferências e colaboradores. Ele não administra chaves de API, não convida nem revoga colaboradores e ainda não altera preferências. Essas capacidades do MCP não implicam disponibilidade no assistente.

Sessões e pins criados por agente são somente metadados: `pinar.create_session` guarda `page` sem screenshot e `pinar.create_pin` guarda o `locator` textual opcional, sem geometria medida. A extensão é a escritora separada do rascunho ativo no navegador: o MCP não reidrata nem sincroniza o rascunho em andamento, e um salvamento posterior explícito da extensão substitui a sessão armazenada com o mesmo id.
