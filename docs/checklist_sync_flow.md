# Checklist sync flow

Este documento descreve o fluxo atual de checklists no app e os logs esperados
para diagnosticar falhas de envio.

## Checklist avulso online

```mermaid
sequenceDiagram
  participant U as Usuario
  participant SV as SelectVehicleScreen
  participant CQ as ChecklistQuestionsScreen
  participant OB as outboxService
  participant CP as checklist processor
  participant API as API

  U->>SV: Inicia checklist avulso
  SV->>API: POST /checklists
  API-->>SV: checklist id + template/entity
  SV->>CQ: navigate(checklistId, templateId, mode CHECKLIST_ONLY)
  U->>CQ: Enviar Checklist
  CQ->>CQ: monta answers + attachments
  Note over CQ: payload.checklistId e fonte de verdade
  CQ->>OB: enqueue checklist answers (processImmediately true)
  OB->>CP: processChecklistSubmission
  CP->>CP: resolve checklistId direto do payload/meta
  loop uma chamada por resposta
    CP->>API: POST /answers multipart
    API-->>CP: sucesso da resposta
  end
  CP-->>OB: sent somente apos confirmacao da API
  OB-->>CQ: entry.status sent
```

Logs esperados:

```text
[ChecklistSubmit] Prepared answers ...
[ChecklistOutbox] Flow: incoming-entry ...
[ChecklistOutbox] Flow: send-answers ...
[ChecklistOutbox] Flow: answers-transport ...
[ChecklistOutbox] Flow: answer-request ...
[ChecklistOutbox] Flow: answer-response ...
[ChecklistSubmit] Enqueued answers ... status: "sent"
```

O checklist online nao usa `/sync/push/checklist-answers`; ele replica o envio
offline de respostas, mas executa imediatamente quando ja existe `checklistId`
do servidor.

Quando uma entrada online possui `payload.checklistId` e nao possui
`localSessionId`/`clientChecklistId` explicito, o processador nao deve hidratar
uma sessao SQLite por `serverChecklistId`. Uma sessao antiga marcada como
`synced` poderia fazer o envio sair pelo caminho `skip-answers-already-synced`
sem executar `POST /answers`. O log esperado nesse caso e:

```text
[ChecklistOutbox] Skipping local session hydration for direct checklist answers ...
```

## Checklist offline

```mermaid
sequenceDiagram
  participant U as Usuario
  participant SV as SelectVehicleScreen
  participant SS as sessionStore SQLite
  participant OB as outboxService
  participant SR as syncOfflineChecklistsRoutine
  participant API as API

  U->>SV: Inicia checklist sem internet
  SV->>SS: createSession(vehicle/template/responses)
  SV->>OB: enqueue create-checklist
  U->>SS: Responde perguntas localmente
  Note over SS: respostas ficam pending/error ate sync
  SR->>SS: lista sessoes pendentes
  SR->>API: POST /checklists
  API-->>SR: checklist id
  SR->>SS: salva serverChecklistId
  loop respostas pendentes
    SR->>API: POST /answers
    API-->>SR: resposta confirmada
    SR->>SS: markAnswerSynced
  end
  SR->>SS: markSessionSynced
```

## Checklist de RDA

```mermaid
flowchart TD
  A["RDA aberto"] --> B["Usuario inicia fechamento"]
  B --> C["Cria sessao de checklist de fechamento"]
  C --> D["ChecklistQuestionsScreen envia respostas"]
  D --> E{"Respostas confirmadas?"}
  E -- "nao" --> F["RDA close fica pendente"]
  E -- "sim" --> G["enqueue route-close"]
  G --> H["Processor RDA resolve entity_id"]
  H --> I["PUT /routes/{id} multipart"]
  I --> J["PUT /vehicles/{id} mileage/entity"]
  J --> K["RDA encerrado"]
```

Pontos de diagnostico:

- O fechamento do RDA depende do checklist de fechamento ter `serverChecklistId`
  e respostas confirmadas.
- O `entity_id` deve vir da entidade selecionada, da rota ou da sessao local.
- A entrada de RDA nao deve ser marcada como enviada antes do `PUT /routes/{id}`
  retornar sucesso.

## Migração SQLite no reconnect

O erro `duplicate column name: sync_status` indica banco local parcialmente
migrado: as colunas `sync_status`/`sync_error` ja existem, mas o
`PRAGMA user_version` ainda permite reexecutar a migracao 2. As migracoes de
colunas agora usam `PRAGMA table_info(...)` antes de `ALTER TABLE ... ADD
COLUMN` e tambem toleram o erro de coluna duplicada como fallback.

Isso preserva a execucao posterior da migracao 3 (`sync_queue`) e evita que o
monitor de reconexao pare com `NativeDatabase.execAsync` rejeitado.
