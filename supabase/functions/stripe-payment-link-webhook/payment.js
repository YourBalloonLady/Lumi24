import { classifyStripeEvent } from '../_shared/christmas-referral.js';

const HANDLED_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
]);

export { classifyStripeEvent };

function timingSafeEqual(left, right) {
  const a = String(left);
  const b = String(right);
  const length = Math.max(a.length, b.length);
  let mismatch = a.length === b.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) {
    mismatch |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

export async function verifyStripeSignature(payload, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) {
    throw new Error('Invalid Stripe signature.');
  }

  const signatures = [];
  let timestamp = '';
  for (const part of String(header).split(',')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const key = part.slice(0, separator);
    const value = part.slice(separator + 1);
    if (key === 't') timestamp = value;
    if (key === 'v1') signatures.push(value);
  }

  const timestampSeconds = Number(timestamp);
  if (!timestamp || !Number.isFinite(timestampSeconds) || signatures.length === 0) {
    throw new Error('Invalid Stripe signature.');
  }
  if (Math.abs(nowSeconds - timestampSeconds) > 300) {
    throw new Error('Stripe signature timestamp is outside the tolerance.');
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  const expected = [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (!signatures.some((signature) => timingSafeEqual(signature, expected))) {
    throw new Error('Invalid Stripe signature.');
  }
}

export function interpretPaymentLinkEvent(event) {
  if (!HANDLED_EVENTS.has(event?.type)) {
    return { disposition: 'ignore' };
  }

  const session = event?.data?.object && typeof event.data.object === 'object'
    ? event.data.object
    : {};
  return {
    disposition: 'apply',
    eventId: typeof event.id === 'string' ? event.id : '',
    eventType: event.type,
    orderReference: typeof session.client_reference_id === 'string' ? session.client_reference_id : '',
    amountPence: Number.isInteger(session.amount_total) ? session.amount_total : null,
    currency: typeof session.currency === 'string' ? session.currency : '',
    paymentStatus: typeof session.payment_status === 'string' ? session.payment_status : '',
    checkoutSessionId: typeof session.id === 'string' ? session.id : '',
    paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : '',
    cardFingerprint: typeof session?.payment_method_details?.card?.fingerprint === 'string'
      ? session.payment_method_details.card.fingerprint
      : '',
  };
}

export function shouldDeliverPaidEffects(result) {
  if (!result || typeof result !== 'object') return false;
  if (result.outcome === 'cancelled_paid') return false;
  if (result.marked_paid === true) return true;
  if (result.outcome === 'not_pending') return true;
  return result.status === 'already_processed' && result.outcome === 'paid';
}

export function shouldAlertCancelledPayment(result) {
  return Boolean(result && result.outcome === 'cancelled_paid' && result.alert_admin === true);
}

export function cancelledPaymentAlertText(reference) {
  const ref = String(reference || '').trim();
  const safe = /^LW[0-9A-F]{8}$/i.test(ref) ? ref.toUpperCase() : 'unknown';
  return `Payment arrived for cancelled order ${safe}. It was not marked Paid. Please sort this manually.`;
}

export async function handlePaymentLinkWebhook({
  payload,
  signature,
  secret,
  nowSeconds,
  applyEvent,
  onPaidOrder,
  onCancelledPayment,
  onChristmasEvent,
}) {
  await verifyStripeSignature(payload, signature, secret, nowSeconds);
  const event = JSON.parse(payload);
  const instruction = interpretPaymentLinkEvent(event);
  const christmas = classifyStripeEvent(event);
  if (instruction.disposition !== 'apply') {
    if (christmas.action === 'release' || christmas.action === 'revoke') {
      if (typeof onChristmasEvent !== 'function') {
        return { status: 500, body: { error: 'Could not update the Christmas referral.' } };
      }
      try {
        await onChristmasEvent(christmas);
      } catch (error) {
        const message = String(error?.message || '');
        if (/not_installed|PGRST202/.test(message)) {
          return { status: 200, body: { received: true, christmas: 'inactive' } };
        }
        console.error('Christmas referral update failed.');
        return { status: 500, body: { error: 'Could not update the Christmas referral.' } };
      }
      return { status: 200, body: { received: true, christmas: christmas.action } };
    }
    return { status: 200, body: { received: true, ignored: true } };
  }
  if (!instruction.eventId) {
    return { status: 400, body: { error: 'Stripe event id is missing.' } };
  }

  const result = await applyEvent(instruction);
  if (shouldAlertCancelledPayment(result)) {
    if (!onCancelledPayment) {
      return { status: 500, body: { error: 'Could not alert that a cancelled order was paid.' } };
    }
    try {
      await onCancelledPayment(instruction, result);
    } catch {
      console.error('Cancelled payment alert failed.');
      return { status: 500, body: { error: 'Could not alert that a cancelled order was paid.' } };
    }
  }
  if (shouldDeliverPaidEffects(result) && onPaidOrder) {
    try {
      await onPaidOrder(instruction, result);
    } catch {
      console.error('Paid order notifications failed.');
      return { status: 500, body: { error: 'Could not finish the paid order notifications.' } };
    }
  }
  return {
    status: 200,
    body: { received: true, outcome: result?.outcome || result?.status || 'recorded' },
  };
}
