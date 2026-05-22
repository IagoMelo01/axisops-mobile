export const OUTBOX_SCHEMA_VERSION = 1;

export const OUTBOX_TYPES = {
  fuel: {
    key: 'fuel',
    label: 'Abastecimento',
    description:
      'Fila de envios de abastecimentos realizados offline ou com erro temporário.',
  },
  expense: {
    key: 'expense',
    label: 'Despesa',
    description:
      'Submissões de despesas aguardando sincronização com o servidor.',
  },
  checklist: {
    key: 'checklist',
    label: 'Checklist',
    description:
      'Respostas de checklist aguardando upload ou reenvio automático.',
  },
  rda: {
    key: 'rda',
    label: 'RDA',
    description:
      'Eventos de abertura/fechamento de rotas armazenados para sincronização.',
  },
  authRevalidation: {
    key: 'authRevalidation',
    label: 'Revalidação de credenciais',
    description:
      'Solicitações para revalidar credenciais após um acesso offline por senha.',
  },
};

export const createEmptyOutboxState = () => ({
  version: OUTBOX_SCHEMA_VERSION,
  queues: Object.keys(OUTBOX_TYPES).reduce((acc, key) => {
    acc[key] = [];
    return acc;
  }, {}),
});

export const cloneOutboxState = (state) =>
  JSON.parse(JSON.stringify(state ?? createEmptyOutboxState()));
