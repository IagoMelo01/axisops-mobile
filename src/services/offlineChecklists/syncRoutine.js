import { syncPendingChecklistSessions } from "./syncService";

export async function syncOfflineChecklistsRoutine(options = {}) {
  return syncPendingChecklistSessions(options);
}

export default syncOfflineChecklistsRoutine;
