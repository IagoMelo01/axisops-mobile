const normalizeStatus = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const normalizeCount = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};

export const isRouteOnlyChecklistSession = (session) => {
  if (!session) return false;
  if (session.mode === "ROUTE_CHECKLIST") return true;
  if (session.meta?.role === "rda-route") return true;

  return (
    session.serverRouteId != null &&
    session.serverChecklistId == null &&
    Boolean(session.meta?.closingChecklistSessionId)
  );
};

export const getChecklistAnswerSyncStats = (session) => {
  const stats = session?.answersSync;
  if (stats && typeof stats === "object") {
    const pending = normalizeCount(stats.pending);
    const sending = normalizeCount(stats.sending ?? stats.syncing);
    const sent = normalizeCount(stats.sent ?? stats.synced);
    const error = normalizeCount(stats.error);

    return {
      pending,
      sending,
      sent,
      error,
      total: normalizeCount(stats.total ?? pending + sending + sent + error),
    };
  }

  const responses =
    session?.responses && typeof session.responses === "object"
      ? Object.values(session.responses)
      : [];

  return responses.reduce(
    (counts, response) => {
      counts.total += 1;
      const status = normalizeStatus(response?.syncStatus ?? response?.sync_status);

      if (status === "synced") {
        counts.sent += 1;
      } else if (status === "syncing" || status === "sending") {
        counts.sending += 1;
      } else if (status === "error" || status === "needs_review") {
        counts.error += 1;
      } else {
        counts.pending += 1;
      }

      return counts;
    },
    { pending: 0, sending: 0, sent: 0, error: 0, total: 0 }
  );
};

export const hasChecklistAnswerSyncWork = (session) => {
  const stats = getChecklistAnswerSyncStats(session);
  return stats.pending + stats.sending + stats.error > 0;
};

export const shouldIgnoreChecklistSessionForSyncStats = (session) =>
  isRouteOnlyChecklistSession(session) && !hasChecklistAnswerSyncWork(session);

export const summarizeChecklistSessionsForSyncStats = (sessions = []) => {
  const counts = { pending: 0, sending: 0, sent: 0, error: 0 };

  sessions.forEach((session) => {
    if (!session || shouldIgnoreChecklistSessionForSyncStats(session)) return;

    const answerStats = getChecklistAnswerSyncStats(session);
    const status = normalizeStatus(session.status);
    const syncStatus = normalizeStatus(session.syncStatus ?? session.sync_status);

    if (
      status === "synced" &&
      syncStatus !== "error" &&
      answerStats.pending === 0 &&
      answerStats.sending === 0 &&
      answerStats.error === 0
    ) {
      counts.sent += 1;
      return;
    }

    if (status === "needs_review" || syncStatus === "error" || answerStats.error > 0) {
      counts.error += 1;
      return;
    }

    if (syncStatus === "syncing" || answerStats.sending > 0) {
      counts.sending += 1;
      return;
    }

    counts.pending += 1;
  });

  return counts;
};
