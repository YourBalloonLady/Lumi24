/* Lumi24 New Year's Eve — visual only.
   SWITCH: set LUMI_NYE_ENABLED to false to turn this off immediately.
   It also turns itself off after 2 January 2027, 23:59:59 UK (GMT).
   This file only decorates the page. It does not read or write an order. */
(function () {
  var LUMI_NYE_ENABLED = true;
  var LUMI_NYE_ENDS_AT = Date.parse('2027-01-02T23:59:59Z');
  var BANNER_TEXT = "New Year's Eve at Lumi24 · Welcome 2027";
  var SPARK_DESKTOP = 14;
  var SPARK_MOBILE = 7;

  function active(now) {
    if (LUMI_NYE_ENABLED !== true) return false;
    var instant = typeof now === 'number' ? now : Date.now();
    return instant <= LUMI_NYE_ENDS_AT;
  }

  var api = {
    enabled: LUMI_NYE_ENABLED,
    endsAt: LUMI_NYE_ENDS_AT,
    active: active,
    bannerText: BANNER_TEXT,
    sparkDesktop: SPARK_DESKTOP,
    sparkMobile: SPARK_MOBILE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document === 'undefined' || !active()) return;

  var path = String((window.location && window.location.pathname) || '');
  if (/\/(?:admin(?:-analytics|-referrals)?|analytics)(?:\.html)?$/.test(path)) return;
  if (document.getElementById('lumi-nye-banner')) return;

  var SPARK_SVG = '<svg class="lumi-nye-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .4l1.15 4.85L14.6 8l-5.45 1.15L8 15.6 6.85 9.15.4 8l5.45-1.15z" fill="#e4c56a"/></svg>';

  var reducedMotion = false;
  var mobile = false;
  try {
    reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    mobile = !!(window.matchMedia && window.matchMedia('(max-width: 768px)').matches);
  } catch (error) {
    reducedMotion = false;
    mobile = false;
  }

  var css = [
    'html.lumi-nye #lumi-nye-banner{box-sizing:border-box;width:100%;max-width:100%;margin:0;padding:8px 12px;display:flex;align-items:center;justify-content:center;gap:8px;overflow:hidden;background:linear-gradient(90deg,#070b14 0%,#121a2b 48%,#1a160f 100%);color:#f3e6c0;text-align:center;font:650 .78rem/1.25 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.06em;border-bottom:1px solid rgba(228,197,106,.55)}',
    'html.lumi-nye #lumi-nye-banner span{white-space:nowrap}',
    'html.lumi-nye .lumi-nye-mark{width:12px;height:12px;flex:0 0 auto}',
    'html.lumi-nye #trust-bar,html.lumi-nye .topbar{background:linear-gradient(90deg,#070b14,#121a2b 52%,#1c1917)!important;color:#f3e6c0!important;box-shadow:inset 0 -1px 0 rgba(228,197,106,.85)}',
    '@media (max-width:768px){html.lumi-nye #trust-bar span{white-space:normal}html.lumi-nye #trust-bar .container{padding-left:10px;padding-right:10px}}',
    'html.lumi-nye #lumina-site-offer{background:linear-gradient(90deg,#121a2b,#1a160f)!important;color:#f3e6c0!important}html.lumi-nye #lumina-site-offer span{color:#e4c56a!important}',
    'html.lumi-nye .hero{position:relative;overflow:hidden;background:radial-gradient(circle at 12% 18%,rgba(228,197,106,.2),transparent 32%),radial-gradient(circle at 88% 0%,rgba(255,255,255,.08),transparent 28%),linear-gradient(145deg,#070b14 0%,#121a2b 48%,#1a160f 100%)!important;color:#f6edd6}',
    'html.lumi-nye .hero h1,html.lumi-nye .hero .hero-title,html.lumi-nye .hero .display-5,html.lumi-nye .hero .display-4{color:#f8f1de!important}',
    'html.lumi-nye .hero p,html.lumi-nye .hero .hero-subtitle,html.lumi-nye .hero .lead,html.lumi-nye .hero .hero-copy,html.lumi-nye .hero .hero-disclaimer,html.lumi-nye .hero .text-muted{color:#d9d0b8!important}',
    'html.lumi-nye .hero strong{color:#f8f1de!important}',
    'html.lumi-nye .hero .hero-title .highlight,html.lumi-nye .hero .highlight{color:#e4c56a!important}',
    'html.lumi-nye .hero .hero-eyebrow,html.lumi-nye .hero .eyebrow,html.lumi-nye .hero .hero-badge{background:rgba(228,197,106,.12)!important;color:#e4c56a!important;border:1px solid rgba(228,197,106,.35)}',
    'html.lumi-nye .hero .btn-ghost,html.lumi-nye .hero .btn-outline-light,html.lumi-nye .hero .btn-soft{color:#f6edd6!important;border-color:rgba(228,197,106,.5)!important;background:rgba(255,255,255,.06)!important}',
    'html.lumi-nye .hero .btn-ghost:hover,html.lumi-nye .hero .btn-outline-light:hover,html.lumi-nye .hero .btn-soft:hover{background:#f6edd6!important;color:#121a2b!important}',
    'html.lumi-nye .hero .category-chip{background:rgba(255,255,255,.08);color:#f6edd6;border-color:rgba(228,197,106,.28)}',
    'html.lumi-nye .hero .category-chip:hover,html.lumi-nye .hero .category-chip.active{background:#e4c56a;color:#121a2b}',
    'html.lumi-nye .hero-chip{background:rgba(15,23,42,.62)!important;color:#f6edd6!important;border-color:rgba(228,197,106,.3)!important}',
    'html.lumi-nye .hero-orb{background:linear-gradient(145deg,rgba(228,197,106,.2),rgba(15,23,42,.45))!important;border-color:rgba(228,197,106,.28)!important;box-shadow:0 30px 80px rgba(7,11,20,.35)!important}',
    'html.lumi-nye .hero-float-card{background:rgba(15,23,42,.86)!important;color:#f6edd6!important;border-color:rgba(228,197,106,.3)!important}',
    'html.lumi-nye .hero-float-card .text-success,html.lumi-nye .hero-chip .text-success{color:#e4c56a!important}',
    'html.lumi-nye .checkout .hero,html.lumi-nye body .hero{border-bottom-color:#e4c56a}',
    'html.lumi-nye .lumi-nye-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% -8%,rgba(228,197,106,.22),transparent 46%),radial-gradient(circle at 100% 0%,rgba(255,255,255,.08),transparent 34%)}',
    'html.lumi-nye .lumi-nye-spark{position:absolute;pointer-events:none;z-index:4;line-height:0}',
    'html.lumi-nye .lumi-nye-spark svg{display:block;width:100%;height:auto}',
    'html.lumi-nye .lumi-nye-spark.lumi-nye-corner{right:18px;top:16px;left:auto;width:12px;height:12px}',
    'html.lumi-nye .btn-primary-lw{box-shadow:0 12px 24px rgba(7,11,20,.22),inset 0 -2px 0 #e4c56a}',
    'html.lumi-nye .btn-success,html.lumi-nye .buy-button,html.lumi-nye .btn-add{box-shadow:0 8px 18px rgba(7,11,20,.12),inset 0 -2px 0 #e4c56a}',
    'html.lumi-nye #lumi-nye-sparkles{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:800}',
    'html.lumi-nye .lumi-nye-dot{position:absolute;top:var(--nye-top);left:var(--nye-left);width:var(--nye-size);height:var(--nye-size);border-radius:50%;background:#f3e6c0;box-shadow:0 0 8px rgba(228,197,106,.85);opacity:var(--nye-opacity);animation:lumi-nye-twinkle var(--nye-dur) ease-in-out var(--nye-delay) infinite}',
    '@keyframes lumi-nye-twinkle{0%,100%{opacity:.18;transform:scale(.7)}50%{opacity:var(--nye-opacity);transform:scale(1)}}',
    '@media (prefers-reduced-motion:reduce){html.lumi-nye #lumi-nye-sparkles{display:none!important}html.lumi-nye .lumi-nye-dot{animation:none!important}}',
    '@media (max-width:380px){html.lumi-nye #lumi-nye-banner{font-size:.7rem;letter-spacing:.03em;gap:6px}}',
    '@media print{html.lumi-nye #lumi-nye-banner,html.lumi-nye #lumi-nye-sparkles,html.lumi-nye .lumi-nye-spark,html.lumi-nye .lumi-nye-glow{display:none!important}}'
  ].join('');

  function elm(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  try {
    document.documentElement.classList.add('lumi-nye');
    var style = elm('style');
    style.id = 'lumi-nye-style';
    style.textContent = css;
    document.head.appendChild(style);

    var banner = elm('p');
    banner.id = 'lumi-nye-banner';
    banner.innerHTML = SPARK_SVG + '<span>' + BANNER_TEXT + '</span>' + SPARK_SVG;
    document.body.prepend(banner);

    function fixedHeaderBottom() {
      if (!window.getComputedStyle || !document.body.querySelectorAll) return 0;
      var vw = window.innerWidth || document.documentElement.clientWidth || 0;
      var bars = [];
      var all = document.body.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.id === 'lumi-nye-banner' || el.id === 'lumi-nye-sparkles') continue;
        var cs = window.getComputedStyle(el);
        if (!cs || cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (el.classList && el.classList.contains('modal')) continue;
        if (!el.getBoundingClientRect) continue;
        var r = el.getBoundingClientRect();
        if (r.width < vw * 0.6 || r.height <= 0 || r.height > 220) continue;
        if (r.bottom <= 1) continue;
        bars.push(r);
      }
      var best = 0;
      var grew = true;
      while (grew) {
        grew = false;
        for (var j = 0; j < bars.length; j++) {
          if (bars[j].top <= best + 2 && bars[j].bottom > best + 1) {
            best = bars[j].bottom;
            grew = true;
          }
        }
      }
      return Math.round(best);
    }

    function keepBannerClear() {
      if (!banner.getBoundingClientRect || !window.getComputedStyle) return;
      var headerBottom = fixedHeaderBottom();
      if (!headerBottom) return;
      var top = banner.getBoundingClientRect().top;
      if (top + 1 >= headerBottom) return;
      var pad = parseFloat(window.getComputedStyle(document.body).paddingTop) || 0;
      document.body.style.paddingTop = Math.ceil(pad + (headerBottom - top)) + 'px';
    }

    keepBannerClear();
    if (window.requestAnimationFrame) window.requestAnimationFrame(keepBannerClear);
    if (window.addEventListener) {
      window.addEventListener('load', keepBannerClear);
      window.addEventListener('resize', keepBannerClear);
    }

    var onCheckout = /\/checkout(?:\.html)?$/.test(path);
    if (!onCheckout) {
      var heroes = document.querySelectorAll('.hero, .media-panel');
      for (var f = 0; f < heroes.length; f++) {
        if (heroes[f].querySelector('.lumi-nye-glow')) continue;
        heroes[f].prepend(elm('div', 'lumi-nye-glow'));
      }
      var panels = document.querySelectorAll('.media-panel, .hero-visual');
      for (var p = 0; p < panels.length; p++) {
        if (panels[p].querySelector('.lumi-nye-spark')) continue;
        var corner = elm('span', 'lumi-nye-spark lumi-nye-corner');
        corner.setAttribute('aria-hidden', 'true');
        corner.innerHTML = SPARK_SVG;
        panels[p].appendChild(corner);
      }
    }

    if (!reducedMotion && !document.getElementById('lumi-nye-sparkles')) {
      var field = elm('div');
      field.id = 'lumi-nye-sparkles';
      field.setAttribute('aria-hidden', 'true');
      var count = mobile ? SPARK_MOBILE : SPARK_DESKTOP;
      for (var i = 0; i < count; i++) {
        var dot = elm('span', 'lumi-nye-dot');
        var size = 2 + (i % 3);
        dot.style.setProperty('--nye-size', size + 'px');
        dot.style.setProperty('--nye-opacity', (0.45 + (i % 4) * 0.12).toFixed(2));
        dot.style.setProperty('--nye-dur', (3.6 + (i % 5) * 0.7) + 's');
        dot.style.setProperty('--nye-delay', (-((i * 0.7) % 4)).toFixed(2) + 's');
        dot.style.setProperty('--nye-top', ((i * 17) % 92) + '%');
        dot.style.setProperty('--nye-left', ((i * 29) % 96) + '%');
        field.appendChild(dot);
      }
      document.body.appendChild(field);
    }
  } catch (error) {
    /* A decorative failure must leave the page usable. */
  }
})();
