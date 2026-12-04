/* Lumi24 festive season — visual only.
   SWITCH: set LUMI_CHRISTMAS_ENABLED to false to turn this off immediately.
   It also turns itself off after 6 January 2027, 23:59:59 UK (GMT).
   This file only decorates the page. It does not read or write an order. */
(function () {
  var LUMI_CHRISTMAS_ENABLED = true;
  var LUMI_CHRISTMAS_ENDS_AT = Date.parse('2027-01-06T23:59:59Z');
  var BANNER_TEXT = "Season's greetings from Lumi24";
  var SNOW_DESKTOP = 18;
  var SNOW_MOBILE = 8;

  function active(now) {
    if (LUMI_CHRISTMAS_ENABLED !== true) return false;
    var instant = typeof now === 'number' ? now : Date.now();
    return instant <= LUMI_CHRISTMAS_ENDS_AT;
  }

  var api = {
    enabled: LUMI_CHRISTMAS_ENABLED,
    endsAt: LUMI_CHRISTMAS_ENDS_AT,
    active: active,
    bannerText: BANNER_TEXT,
    snowDesktop: SNOW_DESKTOP,
    snowMobile: SNOW_MOBILE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document === 'undefined' || !active()) return;

  var path = String((window.location && window.location.pathname) || '');
  if (/\/(?:admin(?:-analytics)?|analytics)(?:\.html)?$/.test(path)) return;
  if (document.getElementById('lumi-xmas-banner')) return;

  var HAT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 28" aria-hidden="true"><path d="M6 18.2c1.1-8.2 5.4-13.4 9.6-14.6 1.1 3.4 4.1 7.2 8.8 10.6 1.5 1.1 3.2 2.2 4.2 3H6z" fill="#9f1239"/><path d="M9.2 16.4c2.5-4.2 5.2-6.8 7.2-7.8" stroke="#fecdd3" stroke-width="1.2" stroke-linecap="round" fill="none"/><circle cx="24.4" cy="8.4" r="3.15" fill="#fffaf3"/><rect x="3" y="17.4" width="26" height="6.3" rx="3.15" fill="#fffaf3"/><rect x="3" y="17.4" width="26" height="6.3" rx="3.15" fill="none" stroke="#e7d3a1" stroke-width=".7"/></svg>';
  var SPARK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .4l1.15 4.85L14.6 8l-5.45 1.15L8 15.6 6.85 9.15.4 8l5.45-1.15z" fill="#e7c98a"/></svg>';
  var FLAKE_SVG = '<svg class="lumi-xmas-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.2v13.6M2 4.3l12 7.4M14 4.3L2 11.7" stroke="#b0893e" stroke-width="1.25" stroke-linecap="round"/><circle cx="8" cy="8" r="1.15" fill="#b0893e"/></svg>';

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
    'html.lumi-xmas #lumi-xmas-banner{box-sizing:border-box;width:100%;max-width:100%;margin:0;padding:7px 12px;display:flex;align-items:center;justify-content:center;gap:8px;overflow:hidden;background:linear-gradient(90deg,#f6f1e6 0%,#fffdf8 48%,#eef6f1 100%);color:#1c3d32;text-align:center;font:600 .78rem/1.2 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.04em;border-bottom:1px solid rgba(176,137,62,.45)}',
    'html.lumi-xmas #lumi-xmas-banner span{white-space:nowrap}',
    'html.lumi-xmas .lumi-xmas-mark{width:12px;height:12px;flex:0 0 auto}',
    'html.lumi-xmas #trust-bar,html.lumi-xmas .topbar{background:linear-gradient(90deg,#15803d,#166534 46%,#0f766e)!important;box-shadow:inset 0 -1px 0 rgba(232,210,150,.9)}',
    'html.lumi-xmas .navbar-brand,html.lumi-xmas .site-header a.fw-bold,html.lumi-xmas .hero-visual{position:relative}',
    'html.lumi-xmas .hero,html.lumi-xmas .media-panel{position:relative}',
    'html.lumi-xmas .lumi-xmas-frost{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% -10%,rgba(255,255,255,.5),transparent 46%),radial-gradient(circle at 100% 0%,rgba(191,219,254,.22),transparent 34%)}',
    'html.lumi-xmas .lumi-xmas-hat,html.lumi-xmas .lumi-xmas-spark{position:absolute;pointer-events:none;z-index:4;line-height:0;visibility:hidden}',
    'html.lumi-xmas .lumi-xmas-hat svg,html.lumi-xmas .lumi-xmas-spark svg{display:block;width:100%;height:auto}',
    'html.lumi-xmas .lumi-xmas-hat.is-wordmark{visibility:visible;left:-1px;top:0;width:16px;transform:translate(-28%,-58%);filter:drop-shadow(0 1px 1px rgba(15,23,42,.18))}',
    'html.lumi-xmas .lumi-xmas-logo-wrap{position:relative;z-index:1;display:block;width:min(100%,480px);max-width:100%;justify-self:center}',
    'html.lumi-xmas .lumi-xmas-logo-wrap .hero-product-image{width:100%;height:auto;max-height:390px;display:block}',
    'html.lumi-xmas .lumi-xmas-logo-wrap .lumi-xmas-hero-hat{visibility:visible;left:39.5%;top:14.5%;width:10%;min-width:26px;max-width:42px;transform:translate(-34%,-84%);filter:drop-shadow(0 1px 1px rgba(15,23,42,.16))}',
    'html.lumi-xmas .lumi-xmas-logo-wrap .lumi-xmas-logo-spark{visibility:visible;left:56.5%;top:17%;width:14px;height:14px;transform:translate(-50%,-50%)}',
    'html.lumi-xmas .lumi-xmas-spark.lumi-xmas-corner{visibility:visible;left:auto;right:18px;top:16px;width:12px;height:12px}',
    'html.lumi-xmas .btn-primary-lw{box-shadow:0 12px 24px rgba(34,197,94,.18),inset 0 -2px 0 #e4c56a}',
    'html.lumi-xmas .btn-success,html.lumi-xmas .buy-button,html.lumi-xmas .btn-add{box-shadow:0 8px 18px rgba(22,101,52,.1),inset 0 -2px 0 #e4c56a}',
    '@media (max-width:991.98px){html.lumi-xmas .lumi-xmas-logo-wrap .hero-product-image{max-height:300px}}',
    'html.lumi-xmas #lumi-xmas-snow{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:800}',
    'html.lumi-xmas .lumi-xmas-flake{position:absolute;top:0;width:var(--xmas-size);height:var(--xmas-size);margin-left:calc(var(--xmas-size) / -2);border-radius:50%;background:#fff;box-shadow:0 0 0 1px rgba(100,116,139,.28);opacity:var(--xmas-opacity);animation:lumi-xmas-fall var(--xmas-dur) linear var(--xmas-delay) infinite}',
    'html.lumi-xmas .lumi-xmas-flake.is-ice{background:#e0f2fe}',
    '@keyframes lumi-xmas-fall{0%{transform:translate3d(0,-8vh,0)}100%{transform:translate3d(var(--xmas-drift),108vh,0)}}',
    '@media (prefers-reduced-motion:no-preference){html.lumi-xmas .lumi-xmas-spark{animation:lumi-xmas-twinkle 4.8s ease-in-out infinite}html.lumi-xmas .lumi-xmas-spark.secondary{animation-delay:1.6s}}',
    '@keyframes lumi-xmas-twinkle{0%,100%{opacity:.4;transform:scale(.82)}50%{opacity:1;transform:scale(1)}}',
    '@media (prefers-reduced-motion:reduce){html.lumi-xmas #lumi-xmas-snow{display:none!important}html.lumi-xmas .lumi-xmas-spark{animation:none!important}}',
    '@media (max-width:380px){html.lumi-xmas #lumi-xmas-banner{font-size:.72rem;letter-spacing:.02em;gap:6px}}',
    '@media print{html.lumi-xmas #lumi-xmas-banner,html.lumi-xmas #lumi-xmas-snow,html.lumi-xmas .lumi-xmas-hat,html.lumi-xmas .lumi-xmas-spark,html.lumi-xmas .lumi-xmas-frost{display:none!important}}'
  ].join('');

  function elm(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function placeLogoHat(brand, img) {
    var hat = brand.querySelector('.lumi-xmas-hat');
    if (!hat || !img.getBoundingClientRect || !brand.getBoundingClientRect) return;
    var ir = img.getBoundingClientRect();
    var br = brand.getBoundingClientRect();
    if (!ir.width || !ir.height) return;
    var hatW = Math.max(16, Math.min(26, ir.width * 0.2));
    var ax = ir.left - br.left + ir.width * 0.412;
    var ay = ir.top - br.top + ir.height * 0.095;
    hat.style.width = hatW + 'px';
    hat.style.left = (ax - hatW * 0.38) + 'px';
    hat.style.top = (ay - hatW * 0.76) + 'px';
    hat.style.visibility = 'visible';
  }

  function placeAccents() {
    var brands = document.querySelectorAll('.navbar-brand');
    for (var i = 0; i < brands.length; i++) {
      var img = brands[i].querySelector('img');
      if (img) placeLogoHat(brands[i], img);
    }
  }

  try {
    document.documentElement.classList.add('lumi-xmas');
    var style = elm('style');
    style.id = 'lumi-xmas-style';
    style.textContent = css;
    document.head.appendChild(style);

    var banner = elm('p');
    banner.id = 'lumi-xmas-banner';
    banner.innerHTML = FLAKE_SVG + '<span>' + BANNER_TEXT + '</span>' + FLAKE_SVG;
    document.body.prepend(banner);

    var onCheckout = /\/checkout(?:\.html)?$/.test(path);
    if (!onCheckout) {
      var frosty = document.querySelectorAll('.hero, .media-panel');
      for (var f = 0; f < frosty.length; f++) {
        if (frosty[f].querySelector('.lumi-xmas-frost')) continue;
        frosty[f].prepend(elm('div', 'lumi-xmas-frost'));
      }
      var panels = document.querySelectorAll('.media-panel');
      for (var p = 0; p < panels.length; p++) {
        if (panels[p].querySelector('.lumi-xmas-spark')) continue;
        var corner = elm('span', 'lumi-xmas-spark lumi-xmas-corner');
        corner.setAttribute('aria-hidden', 'true');
        corner.innerHTML = SPARK_SVG;
        panels[p].appendChild(corner);
      }
    }

    var brands = document.querySelectorAll('.navbar-brand, .site-header a.fw-bold');
    for (var b = 0; b < brands.length; b++) {
      if (brands[b].querySelector('.lumi-xmas-hat')) continue;
      var logo = brands[b].querySelector('img');
      var hat = elm('span', 'lumi-xmas-hat' + (logo ? '' : ' is-wordmark'));
      hat.setAttribute('aria-hidden', 'true');
      hat.innerHTML = HAT_SVG;
      brands[b].appendChild(hat);
    }

    var heroImg = document.querySelector('.hero-product-image');
    if (heroImg && heroImg.parentNode && !(heroImg.closest && heroImg.closest('.lumi-xmas-logo-wrap'))) {
      var wrap = elm('span', 'lumi-xmas-logo-wrap');
      heroImg.parentNode.insertBefore(wrap, heroImg);
      wrap.appendChild(heroImg);
      var heroHat = elm('span', 'lumi-xmas-hat lumi-xmas-hero-hat');
      heroHat.setAttribute('aria-hidden', 'true');
      heroHat.innerHTML = HAT_SVG;
      var spark = elm('span', 'lumi-xmas-spark lumi-xmas-logo-spark');
      spark.setAttribute('aria-hidden', 'true');
      spark.innerHTML = SPARK_SVG;
      wrap.appendChild(heroHat);
      wrap.appendChild(spark);
    }

    if (!reducedMotion && !document.getElementById('lumi-xmas-snow')) {
      var snow = elm('div');
      snow.id = 'lumi-xmas-snow';
      snow.setAttribute('aria-hidden', 'true');
      var count = mobile ? SNOW_MOBILE : SNOW_DESKTOP;
      for (var i = 0; i < count; i++) {
        var flake = elm('span', 'lumi-xmas-flake' + (i % 4 === 0 ? ' is-ice' : ''));
        var size = 3 + (i % 4);
        flake.style.left = ((i * 53) % 100) + '%';
        flake.style.setProperty('--xmas-size', size + 'px');
        flake.style.setProperty('--xmas-opacity', (0.38 + (i % 5) * 0.1).toFixed(2));
        flake.style.setProperty('--xmas-dur', (18 + (i % 6) * 1.7) + 's');
        flake.style.setProperty('--xmas-delay', (-((i * 1.9) % 20)).toFixed(2) + 's');
        flake.style.setProperty('--xmas-drift', (((i % 2) ? 1 : -1) * (14 + (i % 5) * 9)) + 'px');
        snow.appendChild(flake);
      }
      document.body.appendChild(snow);
    }

    if (window.requestAnimationFrame) window.requestAnimationFrame(placeAccents);
    else placeAccents();
    window.addEventListener('load', placeAccents);
    var resizeTick = 0;
    window.addEventListener('resize', function () {
      if (resizeTick) return;
      var schedule = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      resizeTick = schedule(function () {
        resizeTick = 0;
        placeAccents();
      });
    });
  } catch (error) {
    /* A decorative failure must leave the page usable. */
  }
})();
