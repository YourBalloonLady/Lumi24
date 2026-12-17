/* Lumi24 Christmas posting notice.
   Big notice near the top of every customer page:
   "Last day to post before Christmas: Wednesday 23 December.
    Orders placed after that will be posted from Tuesday 29 December."
   It shows through 23:59:59 UK on Tuesday 29 December 2026 (UK is on GMT,
   so that is 23:59:59Z) and then removes itself.

   While the customer scrolls, the notice stays pinned: just below the
   site's fixed header where there is one (desktop home, products,
   account), otherwise at the very top. Sticky navbars and other sticky
   bars are moved down so they sit under the pinned notice. On phones the
   pinned notice shrinks to one short line.

   Information only: it never touches the basket, checkout or payment. */
(function () {
  var NOTICE_ID = 'lumi-posting-notice';
  var SLOT_ID = 'lumi-posting-slot';
  var POSTING_NOTICE_ENDS_AT = Date.parse('2026-12-29T23:59:59Z');
  var HEADING = 'Last day to post before Christmas: Wednesday 23 December';
  var DETAIL = 'Orders placed after that will be posted from Tuesday 29 December.';
  var COMPACT = '\uD83C\uDF84 Last posting day Wed 23 Dec \u00B7 posting resumes Tue 29 Dec';
  var MOBILE_MAX = 768;

  function open(now) {
    var instant = typeof now === 'number' ? now : Date.now();
    return instant <= POSTING_NOTICE_ENDS_AT;
  }

  var api = { id: NOTICE_ID, endsAt: POSTING_NOTICE_ENDS_AT, open: open, heading: HEADING, detail: DETAIL, compact: COMPACT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  var path = String((window.location && window.location.pathname) || '');
  if (/\/(?:admin(?:-analytics|-referrals)?|analytics)(?:\.html)?$/.test(path)) return;

  function elm(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  var notice = null;
  var slot = null;
  var stuck = false;
  var shifted = [];
  var lastPad = '';
  var ticking = false;

  function restoreShifted() {
    for (var i = 0; i < shifted.length; i++) {
      var item = shifted[i];
      if (item.prev === '') item.el.style.removeProperty('top');
      else item.el.style.setProperty('top', item.prev, item.prio);
    }
    shifted = [];
  }

  function unstick() {
    if (!stuck) return;
    stuck = false;
    restoreShifted();
    notice.classList.remove('is-pinned');
    notice.classList.remove('is-compact');
    notice.style.removeProperty('top');
    if (slot && slot.parentNode) {
      slot.parentNode.insertBefore(notice, slot);
      slot.parentNode.removeChild(slot);
    }
    slot = null;
    if (lastPad !== '') {
      document.documentElement.style.removeProperty('scroll-padding-top');
      lastPad = '';
    }
  }

  function remove() {
    unstick();
    var node = document.getElementById(NOTICE_ID);
    if (node && node.parentNode) node.parentNode.removeChild(node);
    var oldSlot = document.getElementById(SLOT_ID);
    if (oldSlot && oldSlot.parentNode) oldSlot.parentNode.removeChild(oldSlot);
    notice = null;
  }

  function isMobile() {
    return (window.innerWidth || document.documentElement.clientWidth) <= MOBILE_MAX;
  }

  /* Bottom edge of any header that is fixed to the top of the screen
     (for example the trust bar plus navbar on the desktop home page). */
  function fixedHeaderBottom() {
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var bars = [];
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === notice || el.id === 'lumi-xmas-snow') continue;
      var cs = getComputedStyle(el);
      if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (el.classList && el.classList.contains('modal')) continue;
      var r = el.getBoundingClientRect();
      if (r.width < vw * 0.6 || r.height <= 0 || r.height > 220) continue;
      if (r.bottom <= 1) continue;
      bars.push(r);
    }
    /* Stack downwards from the top edge: trust bar (0-32) then navbar (32-106). */
    var best = 0;
    var grew = true;
    while (grew) {
      grew = false;
      for (var j = 0; j < bars.length; j++) {
        if (bars[j].top <= best + 2 && bars[j].bottom > best + 1) { best = bars[j].bottom; grew = true; }
      }
    }
    return Math.round(best);
  }

  /* Sticky navbars / bars that pin themselves near the top. */
  function stickyTopElements() {
    var found = [];
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === notice || slot === el) continue;
      var cs = getComputedStyle(el);
      if (cs.position !== 'sticky') continue;
      var top = parseFloat(cs.top);
      if (isNaN(top) || top < 0 || top > 200) continue;
      found.push({ el: el, top: top });
    }
    return found;
  }

  function pin(offset) {
    var rect = notice.getBoundingClientRect();
    slot = elm('div');
    slot.id = SLOT_ID;
    slot.setAttribute('aria-hidden', 'true');
    slot.style.cssText = 'display:block;margin:0;padding:0;border:0;width:100%;height:' + rect.height + 'px';
    notice.parentNode.insertBefore(slot, notice);
    stuck = true;
    notice.classList.add('is-pinned');
    if (isMobile()) notice.classList.add('is-compact');
    notice.style.top = offset + 'px';
    layout(offset);
  }

  function layout(offset) {
    var h = notice.getBoundingClientRect().height;
    restoreShifted();
    var list = stickyTopElements();
    for (var i = 0; i < list.length; i++) {
      var el = list[i].el;
      shifted.push({ el: el, prev: el.style.getPropertyValue('top'), prio: el.style.getPropertyPriority('top') });
      el.style.setProperty('top', (list[i].top + h) + 'px');
    }
    var pad = Math.round(offset + h) + 'px';
    if (pad !== lastPad) {
      document.documentElement.style.setProperty('scroll-padding-top', pad);
      lastPad = pad;
    }
  }

  function update() {
    ticking = false;
    if (!notice || !notice.parentNode && !stuck) return;
    if (!open()) { remove(); return; }
    var offset = fixedHeaderBottom();
    if (!stuck) {
      var top = notice.getBoundingClientRect().top;
      if (top < offset - 0.5 && (window.scrollY || window.pageYOffset) > 0) pin(offset);
      return;
    }
    var slotTop = slot.getBoundingClientRect().top;
    if (slotTop >= offset - 0.5) { unstick(); return; }
    var compact = isMobile();
    if (compact !== notice.classList.contains('is-compact')) notice.classList.toggle('is-compact', compact);
    if (notice.style.top !== offset + 'px') notice.style.top = offset + 'px';
    layout(offset);
  }

  function schedule() {
    if (ticking) return;
    ticking = true;
    (window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); })(update);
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
      '#' + NOTICE_ID + ' .lumi-posting-compact{display:none}',
      '#' + NOTICE_ID + '.is-pinned{position:fixed;left:0;right:0;width:100%;z-index:1025;box-shadow:inset 0 0 0 1px rgba(212,175,55,.35),0 6px 18px rgba(11,61,46,.28)}',
      '@media (max-width:768px){#' + NOTICE_ID + '{padding:14px 14px}#' + NOTICE_ID + ' .lumi-posting-inner{gap:10px}#' + NOTICE_ID + ' .lumi-posting-icon{font-size:1.8rem}#' + NOTICE_ID + ' .lumi-posting-heading{font-size:1.12rem}#' + NOTICE_ID + ' .lumi-posting-detail{font-size:.98rem}',
      '#' + NOTICE_ID + '.is-compact{padding:7px 6px;border-top-width:2px;border-bottom-width:2px}',
      '#' + NOTICE_ID + '.is-compact .lumi-posting-inner{display:none}',
      '#' + NOTICE_ID + '.is-compact .lumi-posting-compact{display:block;color:#f3d98b;font-weight:800;font-size:clamp(.6rem,3.05vw,.8rem);line-height:1.3;letter-spacing:0;white-space:nowrap}}',
      '@media (max-width:380px){#' + NOTICE_ID + ' .lumi-posting-icon{display:none}#' + NOTICE_ID + ' .lumi-posting-heading{font-size:1.05rem}#' + NOTICE_ID + ' .lumi-posting-detail{font-size:.93rem}#' + NOTICE_ID + '.is-compact .lumi-posting-compact{white-space:nowrap}}',
      '@media print{#' + NOTICE_ID + ',#' + SLOT_ID + '{display:none!important}}'
    ].join('');

    if (!document.getElementById(NOTICE_ID + '-style')) {
      var style = elm('style');
      style.id = NOTICE_ID + '-style';
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }

    notice = elm('div');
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
    var compactLine = elm('div', 'lumi-posting-compact');
    compactLine.textContent = COMPACT;
    notice.appendChild(compactLine);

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

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('load', schedule);
    schedule();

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
