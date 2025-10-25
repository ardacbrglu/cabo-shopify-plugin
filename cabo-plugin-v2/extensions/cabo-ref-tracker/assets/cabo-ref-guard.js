/*!
 * Cabo Ref Guard — Buy It Now Interceptor + Cart Attribute Injector (verify-first)
 * - Cookie'yi URL'den yazmaz; doğrulanmış cookie ya da CABO_VERIFIED_TOKEN varsa kullanır.
 * - DF_ACTIVE=false ise çalışmaz (tracker içinde guard-lite zaten var).
 */
(function () {
  if (window.__CABO_REF_GUARD_LOADED__) return;
  window.__CABO_REF_GUARD_LOADED__ = true;

  var DF_ACTIVE = !!(window.CABO_DF_ACTIVE);
  var SETTINGS = window.CABO_REF_GUARD_SETTINGS || {
    tokenParam: "cabo_ref",
    buyItNowClear: false,
  };
  if (!DF_ACTIVE && !(window.Shopify && Shopify.designMode)) return;

  var TOKEN_KEY = SETTINGS.tokenParam || "cabo_ref";
  var BUY_NOW_SELECTORS =
    ".shopify-payment-button__button, .shopify-payment-button__button--unbranded";

  function getCookie(name) {
    var m = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
    return m ? decodeURIComponent(m[2]) : null;
  }
  function currentVerifiedToken() {
    return window.CABO_VERIFIED_TOKEN || getCookie(TOKEN_KEY) || null;
  }

  function injectHiddenAttributeIntoProductForms(token) {
    if (!token) return;
    var forms = document.querySelectorAll('form[action*="/cart/add"]');
    forms.forEach(function (form) {
      var input = form.querySelector('input[name="attributes[' + TOKEN_KEY + ']"]');
      if (!input) {
        input = document.createElement("input");
        input.type = "hidden";
        input.name = 'attributes[' + TOKEN_KEY + ']';
        form.appendChild(input);
      }
      input.value = token;
    });
  }

  async function clearCartIfNeeded() {
    if (!SETTINGS.buyItNowClear) return;
    try {
      await fetch("/cart/clear.js", { method: "POST", headers: { Accept: "application/json" }, credentials: "same-origin" });
    } catch(_){}
  }

  async function addCurrentSelectionToCart(btn, token) {
    var form =
      (btn && btn.closest && btn.closest('form[action*="/cart/add"]')) ||
      document.querySelector('form[action*="/cart/add"]');
    if (!form) throw new Error("Product form not found for Buy It Now.");

    var fd = new FormData(form);
    if (!fd.get("quantity")) fd.set("quantity", "1");
    if (token) fd.set('attributes[' + TOKEN_KEY + ']', token);

    var res = await fetch("/cart/add.js", {
      method: "POST",
      body: fd,
      headers: { Accept: "application/json" },
      credentials: "same-origin",
    });
    if (!res.ok) {
      var txt = await res.text().catch(function(){ return ""; });
      throw new Error("Add to cart failed: " + txt);
    }
    return res.json().catch(function(){ return {}; });
  }

  function bindBuyNowInterceptors(getTokenFn) {
    var bind = function (btn) {
      if (!btn || btn.dataset.caboBound === "1") return;
      btn.dataset.caboBound = "1";

      btn.addEventListener(
        "click",
        async function (e) {
          var token = getTokenFn();
          if (!token) return; // doğrulanmamışsa native davranış

          e.stopImmediatePropagation();
          e.preventDefault();

          if (btn.disabled) return;
          var originalText = btn.innerText;
          btn.disabled = true; btn.style.opacity = "0.7";
          if (originalText && originalText.length < 32) btn.innerText = "Processing…";

          try {
            await clearCartIfNeeded();
            await addCurrentSelectionToCart(btn, token);
            window.location.assign("/checkout");
          } catch (err) {
            try {
              btn.disabled = false; btn.style.opacity = ""; if (originalText) btn.innerText = originalText;
              window.location.assign("/checkout");
            } catch (_) {}
          }
        },
        { capture: true }
      );
    };

    document.querySelectorAll(BUY_NOW_SELECTORS).forEach(bind);
    var mo = new MutationObserver(function(muts){
      muts.forEach(function(m){
        if (m.type !== "childList") return;
        m.addedNodes.forEach(function(n){
          if (!(n instanceof Element)) return;
          if (n.matches && n.matches(BUY_NOW_SELECTORS)) bind(n);
          n.querySelectorAll && n.querySelectorAll(BUY_NOW_SELECTORS).forEach(bind);
        });
      });
    });
    mo.observe(document.documentElement || document.body, { childList: true, subtree: true });
  }

  // boot
  var token = currentVerifiedToken();
  injectHiddenAttributeIntoProductForms(token);
  bindBuyNowInterceptors(function(){ return currentVerifiedToken(); });

  function onVerified(ev){
    token = (ev && ev.detail && ev.detail.token) || currentVerifiedToken();
    injectHiddenAttributeIntoProductForms(token);
  }
  window.addEventListener('cabo:ref-verified', onVerified);
  window.addEventListener('cabo:ref-set', onVerified);
})();
