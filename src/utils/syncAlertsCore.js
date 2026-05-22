const pluralize = (count, singular, plural) =>
  `${count} ${count === 1 ? singular : plural}`;

function normalizeCount(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.floor(parsed);
}

function describeQueueState({ pending, sending, error, online, syncing }) {
  const normalized = {
    pending: normalizeCount(pending),
    sending: normalizeCount(sending),
    error: normalizeCount(error),
  };

  const details = [];

  if (!online) {
    details.push('Sem conexão');
  }

  if (normalized.sending) {
    details.push(
      `${pluralize(normalized.sending, 'formulário enviando', 'formulários enviando')}`
    );
  }

  if (normalized.pending) {
    details.push(
      `${pluralize(
        normalized.pending,
        'formulário aguardando envio',
        'formulários aguardando envio'
      )}`
    );
  }

  if (normalized.error) {
    details.push(
      `${pluralize(normalized.error, 'envio com erro', 'envios com erro')}`
    );
  }

  if (!details.length && syncing) {
    details.push('Sincronizando...');
  }

  if (!details.length) {
    details.push('Tudo sincronizado');
  }

  const status = !online
    ? 'offline'
    : normalized.error
    ? 'error'
    : normalized.sending
    ? 'sending'
    : normalized.pending
    ? 'pending'
    : syncing
    ? 'syncing'
    : 'idle';

  return {
    ...normalized,
    online,
    syncing,
    status,
    details,
    subtitle: details.join(' · '),
    highlightCount:
      normalized.error || normalized.pending || normalized.sending || (syncing ? 1 : 0),
  };
}

module.exports = {
  describeQueueState,
};
