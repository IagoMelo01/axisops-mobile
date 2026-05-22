# Offline Sync em Fila (Checklist, Answers e RDA)

Data: 2026-03-30

## Objetivo

Preparar a API para o fluxo offline com envio em fila item a item, mantendo idempotencia por `client_uuid` e suportando o encadeamento:

1. cria checklist offline
2. recebe `checklist_id` da API
3. envia checklist answers vinculadas ao checklist criado
4. envia route (RDA)

## Mudancas implementadas

Foram adicionados endpoints unitarios de sync (1 item por chamada):

- `POST /api/sync/push/checklists`
- `POST /api/sync/push/checklist-answers`
- `POST /api/sync/push/routes`

Esses endpoints reutilizam a mesma logica do `POST /api/sync/push`:

- upsert por `client_uuid` (ou `id` quando aplicavel)
- validacoes de entidade e autorizacao
- suporte a fotos em base64 (mesmo comportamento atual de sync)
- resposta com `results` e `errors`

O endpoint existente `POST /api/sync/push` continua ativo para lote.

## Contrato por endpoint (fila 1 a 1)

## 1) Checklist

`POST /api/sync/push/checklists`

Payload minimo:

```json
{
  "client_uuid": "3d15e66e-cde3-4e6f-9487-e6b6d53e33d3",
  "vehicle_id": 10,
  "date": "2026-03-30",
  "status": "OK",
  "vehicle_mileage": 123456,
  "photo_odometer": "data:image/jpeg;base64,..."
}
```

Resposta de sucesso:

```json
{
  "server_time": "2026-03-30T12:00:00Z",
  "results": {
    "checklists": [
      {
        "id": 987,
        "client_uuid": "3d15e66e-cde3-4e6f-9487-e6b6d53e33d3",
        "status": "created",
        "updated_at": "2026-03-30T12:00:00Z"
      }
    ],
    "checklist_answers": [],
    "routes": [],
    "expenses": [],
    "refuels": []
  },
  "errors": []
}
```

Use `results.checklists[0].id` para enviar as respostas.

## 2) Checklist Answer

`POST /api/sync/push/checklist-answers`

Pode referenciar checklist de duas formas:

- `checklist_id` (id retornado da API)
- `checklist_client_uuid` (fallback quando o app ainda nao converteu para id)

Exemplo:

```json
{
  "client_uuid": "28ee02b6-aa71-4afb-b6ec-95a302bfe5ef",
  "checklist_id": 987,
  "question_id": 55,
  "answer": "NOT_OK",
  "comment": "Pneu danificado",
  "photo": "data:image/jpeg;base64,..."
}
```

## 3) Route (RDA)

`POST /api/sync/push/routes`

Exemplo:

```json
{
  "client_uuid": "fd5e7538-f058-4af0-8ed2-b9a3f3384a0f",
  "vehicle_id": 10,
  "start_date": "2026-03-30T09:00:00-03:00",
  "origin": "Garagem",
  "destination": "Cliente A",
  "mileage_start": 123456,
  "opening_additional_data": {
    "recebedor": "Maria"
  }
}
```

## Regra de ordenacao da fila

Enviar na ordem:

1. checklists
2. checklist answers (somente apos mapear checklist id)
3. routes (RDA)

Cada request deve carregar apenas 1 item quando houver foto para reduzir risco de payload alto.

## Regra de retry e idempotencia

- Reenvios devem usar o mesmo `client_uuid`.
- O backend faz upsert; reenviar o mesmo item nao deve criar duplicado.
- `errors` com falha de validacao devem ir para `NEEDS_REVIEW`.
- Falhas transientes (rede/timeout/5xx) devem manter item em `RETRY`.

## Diagramas atualizados

- Fluxo geral: `offline_sync_recommended_flow.mmd`
- Sequencia por endpoint: `offline_sync_queue_sequence.mmd`

## Testes adicionados

Arquivo: `tests/Feature/OfflineSyncTest.php`

- idempotencia em `POST /api/sync/push/checklists`
- encadeamento checklist -> answers com `checklist_id` retornado
- idempotencia em `POST /api/sync/push/routes`
