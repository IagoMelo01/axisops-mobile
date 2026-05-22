# Revisão de módulos online e proposta de fluxo offline

## 1. Autenticação e contexto de entidade
- `src/contexts/AuthContext.js` carrega o perfil a partir do token salvo, aplicando dados de usuário, papel e entidade após buscar `/profile` na API e persistindo o token com `AsyncStorage`. Falhas durante o carregamento deixam o usuário anônimo e limpam o contexto, sem fallback local além do token. 【F:src/contexts/AuthContext.js†L1-L95】
- `src/screens/LoginScreen.js` executa `/login` e `/profile`, salvando o token e bloqueando o acesso quando o e-mail não está verificado. Não há cache local de credenciais nem fila para tentativas offline. 【F:src/screens/LoginScreen.js†L1-L82】
- `src/contexts/EntityContext.js` depende do `AuthContext` para inferir entidade corrente, buscar `/entities` para administradores e propagar `entity_id` a cada requisição via `appendEntityParam`. Ele não mantém cópia local além do estado em memória. 【F:src/contexts/EntityContext.js†L1-L160】

## 2. Formulários atuais
### Checklists
- `src/screens/ChecklistListScreen.js` lista `/checklists/paginated` com filtros de entidade e paginação, permitindo abrir itens existentes; não há armazenamento local das páginas carregadas. 【F:src/screens/ChecklistListScreen.js†L17-L210】
- `src/screens/ChecklistQuestionsScreen.js` baixa perguntas (`/questions`) e respostas existentes (`/answers`), exige fotos em determinados estados e enfileira respostas no outbox de checklist. Quando já existe `checklistId` do servidor, o envio é processado imediatamente com uma chamada `multipart/form-data` para `/answers` por resposta; em falha temporária, a entrada permanece para retry. As fotos podem ser capturadas pela câmera ou selecionadas da galeria e são tratadas com `expo-image-manipulator`. 【F:src/screens/ChecklistQuestionsScreen.js†L1-L205】【F:src/screens/ChecklistQuestionsScreen.js†L240-L321】

### RDA (Rotas)
- `src/screens/RDAEntry.js` verifica se existe rota em aberto chamando `/routes` e decide entre telas `RDAOpen` ou `RDAList`. 【F:src/screens/RDAEntry.js†L1-L45】
- `src/screens/RDAOpenScreen.js` carrega `/routes/{id}`, hidrata campos adicionais do contrato e envia fechamento via `PUT /routes/{id}` (incluindo dados adicionais e fotos de hodômetro), além de atualizar o veículo com `PUT /vehicles/{id}`. A tela controla permissões de câmera/galeria e manipulação de imagens, mas depende totalmente das respostas online. 【F:src/screens/RDAOpenScreen.js†L1-L210】【F:src/screens/RDAOpenScreen.js†L400-L570】
- `src/screens/RDAListScreen.js` pagina `/routes/paginated`, filtra por usuário e entidade e não mantém cache local. 【F:src/screens/RDAListScreen.js†L1-L140】

### Abastecimento
- `src/screens/FuelScreen.js` lista `/refuels/paginated`, carrega veículos (`/vehicles`), registra novo abastecimento via `FormData` para `/refuels` com fotos otimizadas e permite exclusões via `DELETE /refuels/{id}`. Todos os dados são mantidos apenas em memória. 【F:src/screens/FuelScreen.js†L1-L220】【F:src/screens/FuelScreen.js†L360-L560】

### Despesas
- `src/screens/ExpenseScreen.js` repete o padrão do abastecimento: lista `/expenses/paginated`, carrega veículos, envia novos gastos com `POST /expenses` (sem anexos) e permite filtros locais, porém sem persistência local. 【F:src/screens/ExpenseScreen.js†L1-L200】【F:src/screens/ExpenseScreen.js†L200-L320】

## 3. Dependências online e classificação de dados
| Fluxo | Endpoints / dados | Classificação | Observações |
|-------|-------------------|---------------|-------------|
| Autenticação | `/login`, `/profile`, token em `AsyncStorage` | Persistente (token e perfil) | Necessário sincronizar perfil para habilitar entidade; pode ser cacheado localmente para login offline restrito. |
| Seleção de entidade | `/entities`, `entity_id` propagado | Persistente (catálogo de entidades do usuário) | Pode ser sincronizado e armazenado em cache com validade. |
| Checklists (lista) | `/checklists/paginated`, `/vehicles` | Persistente | Dados históricos; ideal armazenar últimas páginas para consulta offline read-only. |
| Checklists (respostas) | `/questions`, `/answers`, uploads para `/answers` | Temporários em fila (novas respostas e fotos) + Persistente (perguntas/templates) | Perguntas podem ser sincronizadas e cacheadas; respostas novas precisam entrar em fila até envio. |
| RDA | `/routes`, `/routes/paginated`, `PUT /routes/{id}`, `PUT /vehicles/{id}` | Temporários em fila (aberturas/fechamentos) + Persistente (rotas listadas) | Rotas abertas/fechadas devem ser mantidas localmente até confirmação; atualizações de veículo idem. |
| Abastecimento | `/refuels/paginated`, `POST /refuels`, `DELETE /refuels/{id}`, `/vehicles` | Temporários em fila (novos registros, deleções) + Persistente (histórico de abastecimentos, veículos) | Fotos precisam de fila com metadados e blobs armazenados localmente. |
| Despesas | `/expenses/paginated`, `POST /expenses`, `/vehicles` | Temporários em fila (novos lançamentos) + Persistente (histórico, veículos) | Sem anexos, fila pode guardar payload JSON simples. |
| Recursos auxiliares | `expo-image-picker`, `expo-image-manipulator`, `@react-native-async-storage/async-storage` | Não necessários offline (dependências de captura/seleção já locais) | Apenas exigem permissão local; sincronização não depende deles. |

Dados classificados como “não necessários” para armazenamento offline imediato incluem páginas antigas de listagens paginadas e metainformações de debugging; podem ser obtidos sob demanda quando online.

## 4. Proposta de fluxo offline/online
1. **Camada de persistência local**
   - Criar um módulo de armazenamento (ex.: SQLite/WatermelonDB ou MMKV) para cachear tabelas chave: `profile`, `entities`, `vehicles`, `checklist_templates`, `questions`, `routes`, `refuels`, `expenses` (metadados) e filas (`outbox`).
   - Sincronizar na inicialização usando dados do `AuthContext` e `EntityContext`, abastecendo a UI mesmo sem rede.

2. **Fila (outbox) de envios**
   - Cada formulário (checklist, RDA, abastecimento, despesa) grava submissões em uma fila local com status (`pendente`, `enviando`, `erro`).
   - Incluir payload completo, anexos (URIs locais ou blobs), timestamp e dependências (ex.: `entity_id`, `vehicle_id`).
   - Um serviço em segundo plano verifica conectividade e tenta reenviar sequencialmente; em caso de sucesso, marca como sincronizado e remove da fila.

3. **Sincronização bidirecional**
   - **Download incremental:** usar timestamps/IDs para buscar apenas alterações recentes (ex.: `updated_at > última_sync`) para rotas, checklists, abastecimentos e despesas. Atualizar caches locais.
   - **Upload sequencial:** processar fila em prioridade (RDA > Checklist > Abastecimento > Despesa). Se ocorrer conflito (ex.: rota já encerrada no servidor), sinalizar ao usuário e permitir resolver manualmente.

4. **Resolução de conflitos**
   - Para RDAs: validar se o status local difere do servidor; em caso de divergência, oferecer mesclagem (manter servidor e arquivar local) ou sobrescrever se permitido.
   - Para checklists/abastecimentos/despesas: usar `updated_at` e hash de payload. Se a submissão já existir no servidor (mesmo `id` retornado), descartar duplicados.

5. **Fallback e UX**
   - Indicar claramente quando o app está offline e exibir status dos envios (ex.: badges “pendente de envio”).
   - Permitir reprocessar manualmente itens com erro e cancelar envios ainda não sincronizados.
   - Manter histórico mínimo no cache (ex.: últimos 30 dias) com política de expiração configurável.

6. **Monitoramento e logs**
   - Registrar erros de sincronização localmente para inspeção posterior e, quando online, enviar relatórios resumidos ao backend.

Esse desenho oferece uma base para implementar modo offline sem alterar a lógica de UI existente, priorizando a extração dos acessos a API para um serviço de sincronização centralizado.
