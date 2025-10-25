(function(){
  const root = document.getElementById('cabo-pdp-badge');
  if (!root) return;

  const DF_ACTIVE = !!(window.CABO_DF_ACTIVE);         // 🔒 gate
  const productGid = root.dataset.productGid;
  const initialPriceStr = root.dataset.variantPrice || '';

  const REF = window.CABO_REF || { paramName: 'token', cookieName: 'cabo_ref', cookieDays: 30, debug: false };

  function parseMap(x){ try { return (typeof x === 'string') ? JSON.parse(x || '{}') : (x || {}); } catch { return {}; } }
  const MAP = parseMap(window.CABO_MAP);
  const USE_IDS = (typeof window.CABO_USE_IDS === 'boolean') ? window.CABO_USE_IDS : true;

  const log = (...a) => { if (REF.debug) try { console.log('[Cabo PDP]', ...a); } catch(_){} };
  const moneyToNumber = (s) => { const x = parseFloat(String(s).replace(/[^\d.,]/g,'').replace(',','.')); return isNaN(x) ? 0 : x; };

  function getParam(name) { try { return new URL(location.href).searchParams.get(name); } catch { return null; } }
  function getCookie(name){ const m = document.cookie.match('(^|;)\\s*'+name+'\\s*=\\s*([^;]+)'); return m ? decodeURIComponent(m.pop()) : null; }
  function hasDesignMode(){ return !!(window.Shopify && Shopify.designMode); }

  function hasRef(){
    if (!DF_ACTIVE && !hasDesignMode()) return false;   // ⬅️ aktif değilse gösterme (designMode önizleme hariç)
    if (getCookie(REF.cookieName)) return true;
    return hasDesignMode();
  }

  function getPctForProduct() {
    if (!USE_IDS) return null;
    const entry = MAP[productGid];
    const raw = entry && (entry.discount ?? entry.pct ?? entry.percentage);
    if (raw == null) return null;
    const n = Number(String(raw).replace('%','').trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function renderBanner(pct, {preview=false} = {}) {
    root.innerHTML = '';
    const el = document.createElement('div'); el.className = 'cabo-banner';
    let extra = '';
    const p = moneyToNumber(initialPriceStr);
    if (p > 0) { const discounted = (p * (100 - pct))/100; extra = `<small>Tahmini indirimli fiyat: ${discounted.toFixed(2)}${preview ? ' (önizleme)' : ''}</small>`; }
    else if (preview) { extra = `<small>(önizleme)</small>`; }
    el.innerHTML = `Cabo indirimi: <b>%${pct}</b> ${extra}`; root.appendChild(el);
  }

  function maybeShow() {
    if (!hasRef()) { log('gate/hasRef=false'); return; }
    const pct = getPctForProduct(); if (!pct) return;
    const preview = hasDesignMode() && !(getParam(REF.paramName) || getCookie(REF.cookieName));
    renderBanner(pct, {preview});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeShow);
  else maybeShow();

  document.addEventListener('variant:change', maybeShow);
  window.addEventListener('cabo:ref-set', maybeShow);
})();
