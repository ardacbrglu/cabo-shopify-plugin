(function () {
  'use strict';

  // --- GLOBAL GATE ---
  var DF_ACTIVE = (typeof window !== 'undefined' && window.CABO_DF_ACTIVE !== undefined)
    ? !!window.CABO_DF_ACTIVE
    : true;
  var DESIGN_MODE = !!(window.Shopify && Shopify.designMode);
  if (!DF_ACTIVE && !DESIGN_MODE) return; // IIFE içinde güvenli çıkış
  // --------------------

  var DEFAULTS = {
    PARAM_NAME: 'token',
    LID_PARAM: 'lid',
    COOKIE_NAME: 'cabo_ref',
    COOKIE_DURATION_DAYS: 30,
    CLICK_UPDATE_DELAY_MS: 500,
    DEBUG: false,
    CORS_VERIFY: 'https://cabo-platform-production.up.railway.app/api/shopify_verify/verify',
    STRICT_LID: true,
    AUTO_PDP_BADGE: true,
    AUTO_COLLECTION_BADGE: true
  };

  var cfg = window.CABO_REF || {};
  var PARAM_NAME = typeof cfg.paramName === 'string' ? cfg.paramName : DEFAULTS.PARAM_NAME;
  var LID_PARAM  = typeof cfg.lidParam   === 'string' ? cfg.lidParam   : DEFAULTS.LID_PARAM;
  var COOKIE_NAME = typeof cfg.cookieName === 'string' ? cfg.cookieName : DEFAULTS.COOKIE_NAME;
  var COOKIE_DURATION_DAYS = Number.isFinite(+cfg.cookieDays) ? (+cfg.cookieDays) : DEFAULTS.COOKIE_DURATION_DAYS;
  var CLICK_UPDATE_DELAY_MS = Number.isFinite(+cfg.clickDelay) ? (+cfg.clickDelay) : DEFAULTS.CLICK_UPDATE_DELAY_MS;
  var DEBUG = !!cfg.debug || DEFAULTS.DEBUG;

  var VERIFY_CFG = window.CABO_VERIFY || {};
  var PROXY_PATH = typeof VERIFY_CFG.path === 'string' ? VERIFY_CFG.path : null;  // e.g. "/apps/cabo/verify"
  var CORS_URL   = typeof VERIFY_CFG.cors === 'string' ? VERIFY_CFG.cors : DEFAULTS.CORS_VERIFY;
  var STRICT_LID = (typeof VERIFY_CFG.strictLid === 'boolean') ? VERIFY_CFG.strictLid : DEFAULTS.STRICT_LID;

  function log(){ if (DEBUG && typeof console !== 'undefined') try { console.log.apply(console, arguments); } catch(_){} }

  function buildVerifyUrl(shop) {
    if (PROXY_PATH) {
      var sep = PROXY_PATH.indexOf('?') >= 0 ? '&' : '?';
      return PROXY_PATH + sep + 'shop=' + encodeURIComponent(shop);
    }
    return CORS_URL + '?shop=' + encodeURIComponent(shop);
  }

  function setCookie(name, value, days) {
    var expires = '';
    if (days) { var d = new Date(); d.setTime(d.getTime() + (days * 864e5)); expires = '; expires=' + d.toUTCString(); }
    var secure = (location && location.protocol === 'https:') ? '; Secure' : '';
    document.cookie = name + '=' + encodeURIComponent(value) + expires + '; path=/; SameSite=Lax' + secure;
  }
  function getCookie(name) {
    var m = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return m ? decodeURIComponent(m.pop()) : '';
  }

  function readRefFromUrl() {
    var params = new URLSearchParams(window.location.search);
    var token = params.get(PARAM_NAME) || params.get('ref') || params.get('token');
    var lid = params.get(LID_PARAM) || params.get('link') || null;
    return { token: token || null, lid: lid || null };
  }

  // ---------- MAP HELPERS ----------
  function parseMap(x){ try { return (typeof x === 'string') ? JSON.parse(x||'{}') : (x||{}); } catch { return {}; } }
  function toGid(n){ return 'gid://shopify/Product/' + n; }
  function hasDesignMode(){ return !!(window.Shopify && Shopify.designMode); }
  function getPctForGid(gid){
    var MAP = parseMap(window.CABO_MAP);
    var USE_IDS = (typeof window.CABO_USE_IDS === 'boolean') ? window.CABO_USE_IDS : true;
    if (!USE_IDS) return 0;
    var entry = MAP && MAP[gid];
    var raw = entry && (entry.discount ?? entry.pct ?? entry.percentage);
    var pct = raw ? Number(String(raw).replace('%','').trim()) : 0;
    return Number.isFinite(pct) ? pct : 0;
  }

  // ---------- PDP AUTO BADGE (fallback) ----------
  function isProductPage(){ return /\/products\/[^/]+/i.test(location.pathname); }
  function currentHandle(){ var m = location.pathname.match(/\/products\/([^/?#]+)/i); return m ? decodeURIComponent(m[1]) : null; }
  function findAddToCartButton(){ return document.querySelector('button[name="add"], form[action*="/cart/add"] [type="submit"]'); }
  function renderInlineBanner(targetEl, pct, preview){
    if (!targetEl || pct <= 0) return;
    if (document.querySelector('.cabo-banner--auto')) return;
    var el = document.createElement('div');
    el.className = 'cabo-banner cabo-banner--auto';
    el.style.cssText = 'padding:10px;border-radius:8px;margin-top:12px;background:#e8f9ef;font-weight:600';
    el.textContent = 'Cabo indirimi: %' + pct + (preview ? ' (önizleme)' : '');
    targetEl.parentNode.insertBefore(el, targetEl.nextSibling);
  }
  async function autoPdpBadgeIfNeeded(){
    if (!DEFAULTS.AUTO_PDP_BADGE) return;
    if (!DF_ACTIVE) return;
    if (!isProductPage()) return;
    if (document.getElementById('cabo-pdp-badge')) return; // blok zaten varsa biz girmeyelim
    var hasCookie = !!getCookie(COOKIE_NAME);
    var preview = hasDesignMode() && !hasCookie;
    if (!hasCookie && !preview) return;

    var handle = currentHandle(); if (!handle) return;
    try{
      var r = await fetch('/products/' + handle + '.js', { credentials: 'same-origin' });
      if (!r.ok) return;
      var j = await r.json();
      var gid = toGid(j && j.id);
      var pct = getPctForGid(gid);
      var btn = findAddToCartButton();
      if (pct > 0 && btn) renderInlineBanner(btn, pct, preview);
    }catch(_){}
  }

  // ---------- COLLECTION AUTO BADGES (fallback) ----------
  function findProductLinks(){
    return Array.from(document.querySelectorAll('a.full-unstyled-link, a[href*="/products/"]'));
  }
  function toHandleFromHref(href){
    try{
      var url = new URL(href, location.origin);
      var m = url.pathname.match(/\/products\/([^/?#]+)/i);
      return m ? decodeURIComponent(m[1]) : null;
    }catch{ return null; }
  }
  function injectCardBadge(cardEl, pct, preview){
    if (!pct || !cardEl) return;
    if (cardEl.querySelector('.cabo-card-badge')) return;
    var container = cardEl.querySelector('.card__inner') || cardEl;
    if (container && !container.style.position) container.style.position = 'relative';
    var el = document.createElement('div');
    el.className = 'cabo-card-badge';
    el.textContent = 'Cabo -%' + pct + (preview ? ' (önizleme)' : '');
    el.style.cssText = 'position:absolute;top:8px;left:8px;z-index:3;background:#e8f9ef;border-radius:12px;padding:6px 10px;font-weight:600;font-size:12px;box-shadow:0 1px 3px rgba(0,0,0,.08)';
    (container || cardEl).appendChild(el);
  }
  async function autoCollectionBadgesIfNeeded(){
    if (!DEFAULTS.AUTO_COLLECTION_BADGE) return;
    if (!DF_ACTIVE) return;
    if (document.getElementById('cabo-collection-badge-root')) return; // blok zaten var
    var hasCookie = !!getCookie(COOKIE_NAME);
    var preview = hasDesignMode() && !hasCookie;
    if (!hasCookie && !preview) return;

    var links = findProductLinks();
    if (!links.length) return;

    for (var i=0;i<links.length;i++){
      var a = links[i];
      var card = a.closest('.card-wrapper') || a.closest('[id^="product-card"]') || a.parentElement;
      var handle = toHandleFromHref(a.getAttribute('href') || '');
      if (!card || !handle) continue;

      try{
        var r = await fetch('/products/' + handle + '.js', { credentials: 'same-origin' });
        if (!r.ok) continue;
        var j = await r.json();
        var gid = toGid(j && j.id);
        var pct = getPctForGid(gid);
        if (pct > 0) injectCardBadge(card, pct, preview);
      }catch(_){}
    }
  }

  // ---------- GUARD-LITE (fallback: Guard block yoksa) ----------
  function caboVerifiedToken(){
    return window.CABO_VERIFIED_TOKEN || getCookie(COOKIE_NAME) || null;
  }
  function injectHiddenAttributeIntoProductForms(token) {
    if (!token) return;
    var forms = document.querySelectorAll('form[action*="/cart/add"]');
    forms.forEach(function(form){
      var sel = 'input[name="attributes[' + COOKIE_NAME + ']"]';
      var input = form.querySelector(sel);
      if (!input) {
        input = document.createElement("input");
        input.type = "hidden";
        input.name = 'attributes[' + COOKIE_NAME + ']';
        form.appendChild(input);
      }
      input.value = token;
    });
  }
  async function addCurrentSelectionToCart(btn, token) {
    var form =
      (btn && btn.closest && btn.closest('form[action*="/cart/add"]')) ||
      document.querySelector('form[action*="/cart/add"]');
    if (!form) throw new Error("Product form not found for Buy It Now.");

    var fd = new FormData(form);
    if (!fd.get("quantity")) fd.set("quantity", "1");
    if (token) fd.set('attributes[' + COOKIE_NAME + ']', token);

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
  function ensureGuardLiteBound(){
    if (window.__CABO_REF_GUARD_LOADED__) return; // gerçek Guard blok zaten yüklüyse çık
    var token = caboVerifiedToken();
    if (!token) return;

    // buy-now intercept
    var BUY_NOW_SELECTORS = ".shopify-payment-button__button, .shopify-payment-button__button--unbranded";
    var bind = function(btn){
      if (!btn || btn.dataset.caboLite === "1") return;
      btn.dataset.caboLite = "1";
      btn.addEventListener("click", function(e){
        var t = caboVerifiedToken();
        if (!t) return; // doğrulanmamışsa doğal davranış
        e.stopImmediatePropagation(); e.preventDefault();
        if (btn.disabled) return;
        var originalText = btn.innerText;
        btn.disabled = true; btn.style.opacity = "0.7";
        if (originalText && originalText.length < 32) btn.innerText = "Processing…";
        addCurrentSelectionToCart(btn, t)
          .then(function(){ window.location.assign("/checkout"); })
          .catch(function(){ window.location.assign("/checkout"); });
      }, { capture: true });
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

    injectHiddenAttributeIntoProductForms(token);
    window.addEventListener('cabo:ref-set', function(ev){
      var t2 = (ev && ev.detail && ev.detail.token) || caboVerifiedToken();
      injectHiddenAttributeIntoProductForms(t2);
    });
    window.addEventListener('cabo:ref-verified', function(ev){
      var t3 = (ev && ev.detail && ev.detail.token) || caboVerifiedToken();
      injectHiddenAttributeIntoProductForms(t3);
    });
  }

  // ---------- VERIFY ----------
  var inflight = false;
  async function updateCartAttribute(token){
    if (!token) return;
    try{
      await fetch('/cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
        body: JSON.stringify({ attributes: { [COOKIE_NAME]: token, cabo_ref: token } })
      });
    }catch(e){ console.error('[Cabo] cart attribute error:', e); }
  }

  async function verifyAndPersist() {
    if (inflight) return;
    if (!DF_ACTIVE) { log('[Cabo] function_active=false → verify skip'); return; }

    var fromUrl = readRefFromUrl();
    if (!fromUrl.token) {
      // ref yoksa bile — cookie varsa rozetleri deneyelim
      autoPdpBadgeIfNeeded();
      autoCollectionBadgesIfNeeded();
      ensureGuardLiteBound();
      return;
    }

    inflight = true;
    try {
      var shop = (window.Shopify && window.Shopify.shop) ? window.Shopify.shop : location.hostname;
      var payload = { token: fromUrl.token, lid: fromUrl.lid || undefined, productUrl: window.location.href };

      if (!payload.lid && STRICT_LID) log('[Cabo] lid missing & STRICT_LID=true; backend lid_required dönebilir');

      var url = buildVerifyUrl(shop);
      var opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
      if (!PROXY_PATH) { opts.mode = 'cors'; opts.headers['X-Shopify-Shop-Domain'] = shop; }

      var res = await fetch(url, opts);
      if (!res.ok) { log('[Cabo] verify HTTP status=', res.status); return; }

      var data = await res.json().catch(function(){ return {}; });
      if (!data || !data.ok || !data.token) {
        if (data && data.error) log('[Cabo] verify declined:', data.error);
        return;
      }

      setCookie(COOKIE_NAME, data.token, (DEFAULTS.COOKIE_DURATION_DAYS || 30));
      try { window.CABO_VERIFIED_TOKEN = data.token; } catch(_){}
      try { window.dispatchEvent(new CustomEvent('cabo:ref-set',      { detail: { token: data.token } })); } catch(_){}
      try { window.dispatchEvent(new CustomEvent('cabo:ref-verified', { detail: { token: data.token } })); } catch(_){}
      await updateCartAttribute(data.token);

      autoPdpBadgeIfNeeded();
      autoCollectionBadgesIfNeeded();
      ensureGuardLiteBound();
    } catch (e) {
      console.error('[Cabo] verify error:', e);
    } finally {
      inflight = false;
    }
  }

  // ATC sonrası attribute tazele
  document.addEventListener('click', function (ev) {
    if (!DF_ACTIVE) return;
    var btn = ev.target && (ev.target.closest('button[type="submit"]') || ev.target.closest('button[name="add"]'));
    if (btn && getCookie(COOKIE_NAME)) {
      setTimeout(function () { updateCartAttribute(getCookie(COOKIE_NAME)); }, CLICK_UPDATE_DELAY_MS);
    }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', verifyAndPersist);
  else verifyAndPersist();
})();
