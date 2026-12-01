import type { AssistantSessionItem, SessionWithSummary } from '../types';

function timestampOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/** Open sessions first, then sort each status group from newest to oldest. */
export function sortAssistantSessions(items: AssistantSessionItem[]): AssistantSessionItem[] {
  return [...items].sort((a, b) => {
    const openPriority = Number(b.status === 'open') - Number(a.status === 'open');
    return openPriority || timestampOf(b.startsAt) - timestampOf(a.startsAt);
  });
}

/** Recaps show only open/closed sessions, with the newest session first. */
export function sortAssistantRecaps(items: SessionWithSummary[]): SessionWithSummary[] {
  return items
    .filter(({ session }) => session.status === 'open' || session.status === 'closed')
    .sort((a, b) => timestampOf(b.session.startsAt) - timestampOf(a.session.startsAt));
}
