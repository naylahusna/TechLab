import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useRouter, useRootNavigationState } from 'expo-router';
import { useAuth } from '../auth/AuthProvider';
import { registerDevicePush, stopPushRegistration } from './device';
import { noticeLink } from './inbox';
import { pushStatus } from './status';

export function NotificationRegistration() {
  const { account } = useAuth();
  const uid = account?.uid;
  const router = useRouter();
  const navigation = useRootNavigationState();
  useEffect(() => {
    if (!uid || !navigation?.key) return;
    let active = true;
    let lastNativeToken: string | null = null;
    const register = () => void registerDevicePush(uid, pushStatus.set);
    register();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && pushStatus.getSnapshot() !== 'loading') register();
    });
    const subscriptions: { remove(): void }[] = [];
    if (
      Platform.OS !== 'web' &&
      Constants.appOwnership !== 'expo' &&
      Constants.executionEnvironment !== 'storeClient'
    ) {
      void import('expo-notifications')
        .then(async (n) => {
          if (!active) return;
          const open = (response: import('expo-notifications').NotificationResponse) => {
            const data = response.notification.request.content.data;
            if (!active || !data || data.ownerId !== uid) return;
            const link = noticeLink(data.path);
            if (!link) return;
            router.push(link.path as '/izin');
            void n.clearLastNotificationResponseAsync();
          };
          subscriptions.push(n.addNotificationResponseReceivedListener(open));
          subscriptions.push(
            n.addPushTokenListener(({ data }) => {
              const token = typeof data === 'string' ? data : JSON.stringify(data);
              if (lastNativeToken === null) {
                lastNativeToken = token;
                return;
              }
              if (token !== lastNativeToken) {
                lastNativeToken = token;
                register();
              }
            }),
          );
          const previous = await n.getLastNotificationResponseAsync();
          if (previous) open(previous);
        })
        .catch(() => {
          if (active) pushStatus.set('error');
        });
    }
    return () => {
      active = false;
      stopPushRegistration();
      foreground.remove();
      subscriptions.forEach((s) => s.remove());
    };
  }, [uid, router, navigation?.key]);
  return null;
}
