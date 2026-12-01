import { analyzeSentiment } from '../../ai/classifier';
import type { Classification } from './model';

const modelSource = 'local:model-edom.json (LinearSVC; eksperimental)';

/** Analyze one stored permission reason on-device. No HTTP request is made. */
export function classifyPermissionReason(reason: string): Classification {
  const prediction = analyzeSentiment(reason);
  if (prediction.label === null) {
    return {
      aiStatus: 'unavailable',
      aiSentiment: null,
      aiConfidence: null,
      aiSource: modelSource,
      aiError: prediction.status === 'empty_input'
        ? 'Alasan kosong dan belum dapat dianalisis. Asisten dapat meninjau secara manual.'
        : 'Kata dalam alasan belum dikenali model. Asisten dapat meninjau secara manual.',
    };
  }
  return {
    aiStatus: 'completed',
    aiSentiment: prediction.label,
    aiConfidence: null,
    aiSource: modelSource,
    aiError: null,
  };
}
