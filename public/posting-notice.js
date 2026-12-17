/* Lumi24 Christmas posting notice.
   Big notice near the top of every customer page:
   "Last day to post before Christmas: Wednesday 23 December.
    Orders placed after that will be posted from Tuesday 29 December."
   It shows through 23:59:59 UK on Tuesday 29 December 2026 (UK is on GMT,
   so that is 23:59:59Z) and then removes itself.
   Information only: it never touches the basket, checkout or payment. */
(function () {
  var NOTICE_ID = 'lumi-posting-notice';
  var POSTING_NOTICE_ENDS_AT = Date.parse('2026-12-29T23:59:59Z');
  var HEADING = 'Last day to post before Christmas: Wednesday 23 December';
  var DETAIL = 'Orders placed after that will be posted from Tuesday 29 December.';

  function open(now) {
    var instant = typeof now === 'number' ? now : Date.now();
    return instant <= POSTING_NOTICE_ENDS_AT;
  }

  var api = { id: NOTICE_ID, endsAt: POSTING_NOTICE_ENDS_AT, open: open, heading: HEADING, detail: DETAIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  var path = String((window.location && window.location.pathname) || '');
  if (/\/(?:admin(?:-analytics|-referrals)?|analytics)(?:\.html)?$/.test(path)) return;

  function remove() {
    var node = document.getElementById(NOTICE_ID);
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }

  function elm(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function place() {
    if (!document.body || document.getElementById(NOTICE_ID)) return;

    var css = [
      '#' + NOTICE_ID + '{box-sizing:border-box;position:relative;z-index:2;display:block;width:100%;max-width:100%;margin:0;padding:18px 20px;background:linear-gradient(135deg,#0b3d2e 0%,#14532d 55%,#0f3f2c 100%);color:#fdf6e3;text-align:center;border-top:3px solid #d4af37;border-bottom:3px solid #d4af37;box-shadow:inset 0 0 0 1px rgba(212,175,55,.35),0 6px 18px rgba(11,61,46,.18);font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}',
      '#' + NOTICE_ID + ' .lumi-posting-inner{display:flex;align-items:center;justify-content:center;gap:16px;max-width:1100px;margin:0 auto}',
      '#' + NOTICE_ID + ' .lumi-posting-icon{flex:0 0 auto;font-size:2.3rem;line-height:1;filter:drop-shadow(0 1px 1px rgba(0,0,0,.25))}',
      '#' + NOTICE_ID + ' .lumi-posting-text{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '#' + NOTICE_ID + ' .lumi-posting-heading{display:block;margin:0;color:#f3d98b;font-weight:800;font-size:1.45rem;line-height:1.25;letter-spacing:.01em}',
      '#' + NOTICE_ID + ' .lumi-posting-detail{display:block;margin:0;color:#fdf6e3;font-weight:600;font-size:1.12rem;line-height:1.35}',
      '@media (max-width:768px){#' + NOTICE_ID + '{padding:14px 14px}#' + NOTICE_ID + ' .lumi-posting-inner{gap:10px}#' + NOTICE_ID + ' .lumi-posting-icon{font-size:1.8rem}#' + NOTICE_ID + ' .lumi-posting-heading{font-size:1.12rem}#' + NOTICE_ID + ' .lumi-posting-detail{font-size:.98rem}}',
      '@media (max-width:380px){#' + NOTICE_ID + ' .lumi-posting-icon{display:none}#' + NOTICE_ID + ' .lumi-posting-heading{font-size:1.05rem}#' + NOTICE_ID + ' .lumi-posting-detail{font-size:.93rem}}',
      '@media print{#' + NOTICE_ID + '{display:none!important}}'
    ].join('');

    if (!document.getElementById(NOTICE_ID + '-style')) {
      var style = elm('style');
      style.id = NOTICE_ID + '-style';
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }

    var notice = elm('div');
    notice.id = NOTICE_ID;
    notice.setAttribute('role', 'status');

    var inner = elm('div', 'lumi-posting-inner');
    var icon = elm('span', 'lumi-posting-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '\uD83C\uDF84';
    var text = elm('div', 'lumi-posting-text');
    var heading = elm('strong', 'lumi-posting-heading');
    heading.textContent = HEADING;
    var detail = elm('span', 'lumi-posting-detail');
    detail.textContent = DETAIL;
    text.appendChild(heading);
    text.appendChild(detail);
    inner.appendChild(icon);
    inner.appendChild(text);
    var icon2 = elm('span', 'lumi-posting-icon');
    icon2.setAttribute('aria-hidden', 'true');
    icon2.textContent = '\uD83D\uDCE6';
    inner.appendChild(icon2);
    notice.appendChild(inner);

    /* Sit straight after the small "Season's greetings" strip when it is
       there, so on desktop pages with a fixed header the notice starts
       below that header and is never covered by it. */
    var greetings = document.getElementById('lumi-xmas-banner');
    if (greetings && greetings.parentNode === document.body) {
      if (greetings.nextSibling) document.body.insertBefore(notice, greetings.nextSibling);
      else document.body.appendChild(notice);
    } else {
      document.body.insertBefore(notice, document.body.firstChild);
    }

    var timer = setInterval(function () {
      if (open()) return;
      clearInterval(timer);
      remove();
    }, 60000);
  }

  try {
    if (!open()) return;
    if (document.body) place();
    else document.addEventListener('DOMContentLoaded', function () { try { place(); } catch (e) {} }, { once: true });
  } catch (error) {
    /* A notice failure must leave the page and checkout usable. */
  }
})();
