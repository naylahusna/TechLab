export type ActivityNotificationDispatch =
  | { kind: 'session-opened' | 'session-closed' | 'session-cancelled'; sessionId: string }
  | { kind: 'permission-decided'; permissionId: string }
  | { kind: 'attendance-manual-updated'; overrideId: string }
  | {
      kind: 'schedule-changed';
      scheduleId: string;
      previous: {
        title: string;
        startAtMs: number;
        endAtMs: number;
        location: string;
      };
    }
  | { kind: 'schedule-cancelled'; scheduleId: string }
  | { kind: 'class-cancelled'; classId: string }
  | { kind: 'bill-created'; billId: string };

export function createActivityNotificationDispatcher({
  baseUrl,
  getIdToken,
  fetcher = fetch,
  timeoutMs = 8_000,
}: {
  baseUrl?: string | null;
  getIdToken: () => Promise<string | null>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}) {
  const normalizedBase = baseUrl ? baseUrl.trim().replace(/\/+$/, '') : '';
  return async function dispatch(payload: ActivityNotificationDispatch): Promise<boolean> {
    if (!normalizedBase) return false;
    let idToken: string | null = null;
    try {
      idToken = await getIdToken();
    } catch {
      return false;
    }
    if (!idToken) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(`${normalizedBase}/api/notifications/dispatch`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return response.ok;
    } catch {
      // Best-effort only: notification delivery failures must never break primary mutations.
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
}
