/* Christmas offer page helpers. This file does not create a code. */
(function (root) {
  var PATTERN = /^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

  function normalise(value) {
    return String(value || '').trim().toUpperCase();
  }

  function valid(value) {
    return PATTERN.test(normalise(value));
  }

  function refFromSearch(search) {
    var params = new URLSearchParams(String(search || ''));
    var code = normalise(params.get('ref'));
    return valid(code) ? code : '';
  }

  function shareUrl(code) {
    var clean = normalise(code);
    if (!valid(clean)) return 'https://www.lumi24.org/christmas';
    return 'https://www.lumi24.org/christmas?ref=' + clean;
  }

  var api = {
    valid: valid,
    normalise: normalise,
    refFromSearch: refFromSearch,
    shareUrl: shareUrl
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LuminaChristmasOffer = api;
})(typeof window !== 'undefined' ? window : globalThis);
