import { resolveCloudApiBaseUrl } from '../../services/api/cloud';
import { developmentServiceUrl } from '../../services/firebase/app';
import { getFirebaseAuth } from '../../services/firebase/auth';
import {
  createActivityNotificationDispatcher,
  type ActivityNotificationDispatch,
} from './dispatch-core';

export { createActivityNotificationDispatcher, type ActivityNotificationDispatch };

let defaultDispatcher:
  | ((payload: ActivityNotificationDispatch) => Promise<boolean>)
  | undefined;

export function dispatchActivityNotification(
  payload: ActivityNotificationDispatch,
): Promise<boolean> {
  if (!defaultDispatcher) {
    defaultDispatcher = createActivityNotificationDispatcher({
      baseUrl: developmentServiceUrl(
        resolveCloudApiBaseUrl(process.env.EXPO_PUBLIC_PAYMENT_API_URL),
      ),
      getIdToken: async () => {
        const user = getFirebaseAuth().currentUser;
        if (!user) return null;
        return user.getIdToken();
      },
    });
  }
  return defaultDispatcher(payload);
}
