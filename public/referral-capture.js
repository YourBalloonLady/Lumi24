/* Saves a friend's Christmas code from a ?ref=XMAS-... link on shop pages,
   using the same browser storage key and tidying as /christmas and checkout.
   It does not read or change an order. */
(function () {
  var PATTERN = /^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

  function clean(value) {
    return String(value || '')
      .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
      .replace(/[\s\u00a0\u200b-\u200f\u2028-\u202f\u2060\ufeff]+/g, '')
      .toUpperCase();
  }

  function normalise(value) {
    var code = clean(value);
    if (PATTERN.test(code)) return code;
    var direct = code.match(/^XMAS[-_]?([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8})$/);
    return direct ? 'XMAS-' + direct[1] : '';
  }

  try {
    var ref = normalise(new URLSearchParams(String(window.location.search || '')).get('ref'));
    if (ref) localStorage.setItem('referral_code', ref);
  } catch (error) {}
})();
