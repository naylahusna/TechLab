import { resolveCloudApiBaseUrl } from '../../services/api/cloud';
import { developmentServiceUrl } from '../../services/firebase/app';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { createPaymentApiClient } from './api';

export const paymentApiBaseUrl = developmentServiceUrl(
  resolveCloudApiBaseUrl(process.env.EXPO_PUBLIC_PAYMENT_API_URL),
);
export const paymentApiConfigured = Boolean(paymentApiBaseUrl);

export const paymentApi = createPaymentApiClient({
  baseUrl: paymentApiBaseUrl,
  getIdToken: async () => {
    const user = getFirebaseAuth().currentUser;
    if (!user) return null;
    return user.getIdToken();
  },
});
