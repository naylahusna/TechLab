import { buildPaymentAppFromEnv } from '../payment.mjs';

const app = buildPaymentAppFromEnv(process.env, { requireMidtransKey: false });

export default app;
