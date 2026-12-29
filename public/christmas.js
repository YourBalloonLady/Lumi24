/* Lumi24 Christmas decorations are off.
   Visual only. Promo codes, gift vouchers and referral codes are unchanged. */
(function () {
  var LUMI_CHRISTMAS_ENABLED = false;

  function active() {
    return false;
  }

  var api = {
    enabled: LUMI_CHRISTMAS_ENABLED,
    active: active,
    bannerText: ''
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
