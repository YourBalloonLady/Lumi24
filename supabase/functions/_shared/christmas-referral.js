// Christmas referral rules shared by the webhook, the paid email, and tests.
// Codes are minted in the database. This file does not write an order.

export const CHRISTMAS_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CHRISTMAS_CODE = /^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;
export const CHRISTMAS_DISCOUNT = 15;
export const OFFER_ENDS_AT = '2027-01-06T23:59:59Z';
export const REWARD_EXPIRES_AT = '2027-01-20T23:59:59Z';
export const SHARE_ORIGIN = 'https://www.lumi24.org/christmas';

export function isChristmasCode(value) {
  return CHRISTMAS_CODE.test(String(value || '').trim().toUpperCase());
}

export function generateChristmasCode(bytes) {
  const raw = bytes instanceof Uint8Array ? bytes : crypto.getRandomValues(new Uint8Array(32));
  const limit = CHRISTMAS_ALPHABET.length * Math.floor(256 / CHRISTMAS_ALPHABET.length);
  let suffix = '';
  for (let index = 0; index < raw.length && suffix.length < 8; index += 1) {
    if (raw[index] < limit) suffix += CHRISTMAS_ALPHABET[raw[index] % CHRISTMAS_ALPHABET.length];
  }
  if (suffix.length < 8) throw new Error('A Christmas code needs more random bytes.');
  return `XMAS-${suffix}`;
}

export function normaliseEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return '';
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  local = local.split('+')[0];
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  if (!local || !domain) return '';
  return `${local}@${domain}`;
}

export function normaliseAddress(customer) {
  const source = customer && typeof customer === 'object' ? customer : {};
  const postcode = String(source.postcode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const line = String(source.address1 || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!postcode || !line) return '';
  return `${postcode}|${line}`;
}

export function sameCustomer(left, right) {
  const email = normaliseEmail(left?.email) && normaliseEmail(left?.email) === normaliseEmail(right?.email);
  const address = normaliseAddress(left) && normaliseAddress(left) === normaliseAddress(right);
  const user = left?.userId && right?.userId && String(left.userId) === String(right.userId);
  const card = left?.fingerprint && right?.fingerprint && String(left.fingerprint) === String(right.fingerprint);
  return Boolean(email || address || user || card);
}

export function shareUrl(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!isChristmasCode(clean)) return SHARE_ORIGIN;
  return `${SHARE_ORIGIN}?ref=${clean}`;
}

export function christmasEmailFields(code) {
  const accessCode = String(code || '').trim().toUpperCase();
  if (!isChristmasCode(accessCode)) return {};
  const url = shareUrl(accessCode);
  const text = [
    'Give a friend £15 for Christmas, get £15 back',
    '',
    `Your Christmas code: ${accessCode}`,
    `Share this link: ${url}`,
    'It works once. Your friend gets £15 off the order where they use it, after their payment is confirmed. You then get £15 off your next order.',
    'The offer ends at the end of 6 January 2027.',
  ].join('\n');
  const html = [
    '<div style="margin-top:28px;padding:20px;border:1px solid #e7d3a1;border-radius:16px;background:#f6f1e6;color:#1c3d32;font-family:Inter,Arial,sans-serif;">',
    '<p style="margin:0 0 8px;font-size:20px;font-weight:800;">Give a friend £15 for Christmas, get £15 back</p>',
    `<p style="margin:0 0 8px;">Your Christmas code: <strong style="letter-spacing:.06em;">${accessCode}</strong></p>`,
    `<p style="margin:0 0 8px;">Share this link: <a href="${url}" style="color:#166534;">${url}</a></p>`,
    '<p style="margin:0;">It works once. Your friend gets £15 off the order where they use it, after their payment is confirmed. You then get £15 off your next order. The offer ends at the end of 6 January 2027.</p>',
    '</div>',
  ].join('');
  return {
    christmas_code: accessCode,
    christmas_share_url: url,
    christmas_section_text: text,
    christmas_section_html: html,
  };
}

function sessionOf(event) {
  const object = event?.data?.object && typeof event.data.object === 'object' ? event.data.object : {};
  const reference = typeof object.client_reference_id === 'string' ? object.client_reference_id : '';
  const paymentIntent = typeof object.payment_intent === 'string' ? object.payment_intent : '';
  const fingerprint = typeof object?.payment_method_details?.card?.fingerprint === 'string'
    ? object.payment_method_details.card.fingerprint
    : '';
  return { object, reference, paymentIntent, fingerprint };
}

// Confirmed money is payment_status paid on a completed session, or
// async_payment_succeeded. Anything else must not issue a code or a reward.
export function classifyStripeEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  const { object, reference, paymentIntent, fingerprint } = sessionOf(event);
  const paymentStatus = typeof object.payment_status === 'string' ? object.payment_status : '';
  const base = { eventType: type, reference, paymentIntent, fingerprint, paymentStatus };

  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    if (paymentStatus === 'paid') return { ...base, action: 'confirm' };
    return { ...base, action: 'wait' };
  }

  if (type === 'checkout.session.async_payment_failed' || type === 'checkout.session.expired') {
    return { ...base, action: 'release', reason: type };
  }

  if (type === 'charge.refunded') {
    const amount = Number.isInteger(object.amount) ? object.amount : null;
    const refunded = Number.isInteger(object.amount_refunded) ? object.amount_refunded : 0;
    if (!(refunded > 0)) return { ...base, action: 'ignore' };
    const full = amount !== null && refunded >= amount;
    const metadata = object.metadata && typeof object.metadata === 'object' ? object.metadata : {};
    return {
      ...base,
      action: 'revoke',
      reference: String(metadata.order_reference || metadata.client_reference_id || reference || ''),
      reason: full ? 'refund_full' : 'refund_partial',
      full,
      amountPence: amount,
      refundedPence: refunded,
    };
  }

  if (type === 'charge.dispute.created') {
    const metadata = object.metadata && typeof object.metadata === 'object' ? object.metadata : {};
    return {
      ...base,
      action: 'revoke',
      reference: String(metadata.order_reference || metadata.client_reference_id || reference || ''),
      reason: 'dispute',
      full: true,
      amountPence: Number.isInteger(object.amount) ? object.amount : null,
      refundedPence: Number.isInteger(object.amount) ? object.amount : null,
    };
  }

  return { ...base, action: 'ignore' };
}
