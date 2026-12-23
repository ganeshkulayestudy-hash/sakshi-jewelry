// Thin, locked-down Razorpay REST client. Server-side only: the key secret never reaches the browser.
import { config } from './config.js';

async function rz(method, path, body) {
  const { keyId, keySecret, apiBase } = config.razorpay;
  const resp = await fetch(apiBase + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64') },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw Object.assign(new Error(data?.error?.description || 'Payment gateway error'), { status: resp.status, gateway: true });
  return data;
}

export const createOrder = (order) =>
  rz('POST', '/orders', { amount: order.total_paise, currency: 'INR', receipt: order.order_no });
export const orderPayments = (gatewayOrderId) =>
  rz('GET', `/orders/${encodeURIComponent(gatewayOrderId)}/payments`);
export const capturePayment = (paymentId, amountPaise) =>
  rz('POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: 'INR' });
export const refundPayment = (paymentId, amountPaise, receipt) =>
  rz('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, receipt });
export const ping = () => rz('GET', '/orders?count=1');
