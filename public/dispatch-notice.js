/* Lumi24 dispatch notice.
   Sitewide banner: orders placed now will be dispatched from Monday 4 January.
   Checkout also shows an inline notice that orders will now be sent from 4 January.
   It stays up through 23:59:59 UK on Monday 4 January 2027 (UK is on GMT,
   so that is 23:59:59Z) and then removes itself.
   Information only: it never touches the basket, checkout or payment. */
(function () {
  var NOTICE_ID = 'lumi-dispatch-notice';
  var CHECKOUT_NOTICE_ID = 'lumi-checkout-dispatch-notice';
  var DISPATCH_NOTICE_ENDS_AT = Date.parse('2027-01-04T23:59:59Z');
  var BANNER_TEXT = 'Orders placed now will be dispatched from Monday 4 January.';
  var CHECKOUT_TEXT = 'Orders will now be sent from 4 January.';

  function open(now) {
    var instant = typeof now === 'number' ? now : Date.now();
    return instant <= DISPATCH_NOTICE_ENDS_AT;
  }

  var api = {
    id: NOTICE_ID,
    checkoutId: CHECKOUT_NOTICE_ID,
    endsAt: DISPATCH_NOTICE_ENDS_AT,
    open: open,
    bannerText: BANNER_TEXT,
    checkoutText: CHECKOUT_TEXT
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  var path = String((window.location && window.location.pathname) || '');
  if (/\/(?:admin(?:-analytics|-referrals)?|analytics)(?:\.html)?$/.test(path)) return;

  function elm(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function removeBanner() {
    var node = document.getElementById(NOTICE_ID);
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }

  function syncCheckoutNotice() {
    var node = document.getElementById(CHECKOUT_NOTICE_ID);
    if (!node) return;
    node.hidden = !open();
  }

  function hideExpired() {
    removeBanner();
    syncCheckoutNotice();
  }

  function placeBanner() {
    if (!document.body || document.getElementById(NOTICE_ID) || !open()) return;

    var css = [
      '#' + NOTICE_ID + '{box-sizing:border-box;position:relative;z-index:2;display:flex;align-items:center;justify-content:center;gap:10px;width:100%;max-width:100%;margin:0;padding:12px 16px;background:linear-gradient(90deg,#070b14 0%,#121a2b 48%,#1a160f 100%);color:#f3e6c0;text-align:center;border-bottom:1px solid rgba(228,197,106,.55);box-shadow:inset 0 -1px 0 rgba(228,197,106,.28);font:650 .95rem/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.01em}',
      '#' + NOTICE_ID + ' .lumi-dispatch-mark{flex:0 0 auto;width:11px;height:11px}',
      '#' + NOTICE_ID + ' strong{color:#e4c56a;font-weight:800}',
      '#' + NOTICE_ID + ' span{min-width:0}',
      '@media (max-width:768px){#' + NOTICE_ID + '{padding:11px 12px;font-size:.86rem;gap:8px}}',
      '@media (max-width:380px){#' + NOTICE_ID + '{font-size:.8rem;letter-spacing:0}#' + NOTICE_ID + ' .lumi-dispatch-mark{display:none}}',
      '@media print{#' + NOTICE_ID + '{display:none!important}}'
    ].join('');

    if (!document.getElementById(NOTICE_ID + '-style')) {
      var style = elm('style');
      style.id = NOTICE_ID + '-style';
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }

    var notice = elm('p');
    notice.id = NOTICE_ID;
    notice.setAttribute('role', 'status');
    var mark = '<svg class="lumi-dispatch-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .4l1.15 4.85L14.6 8l-5.45 1.15L8 15.6 6.85 9.15.4 8l5.45-1.15z" fill="#e4c56a"/></svg>';
    notice.innerHTML = mark + '<span>Orders placed now will be dispatched from <strong>Monday 4 January</strong>.</span>' + mark;

    var nye = document.getElementById('lumi-nye-banner');
    if (nye && nye.parentNode === document.body) {
      if (nye.nextSibling) document.body.insertBefore(notice, nye.nextSibling);
      else document.body.appendChild(notice);
    } else {
      document.body.insertBefore(notice, document.body.firstChild);
    }
  }

  function start() {
    try {
      syncCheckoutNotice();
      if (open()) placeBanner();
      else hideExpired();
      var timer = setInterval(function () {
        if (open()) return;
        clearInterval(timer);
        hideExpired();
      }, 30000);
    } catch (error) {
      /* A notice failure must leave the page and checkout usable. */
    }
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
