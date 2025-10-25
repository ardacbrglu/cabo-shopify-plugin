(function(){
  const ROOT = document.getElementById('cabo-collection-badge-root');
  if (!ROOT) return;

  const DF_ACTIVE = !!(window.CABO_DF_ACTIVE);        // 🔒 gate
  const REF = window.CABO_REF || { paramName: 'token', cookieName: 'cabo_ref', debug:false };
  function parseMap(x){ try { return (typeof x === 'string') ? JSON.parse(x||'{}') : (x||{}); } catch { return {}; } }
  const MAP = parseMap(window.CABO_MAP);
  const USE_IDS = (typeof window.CABO_USE_IDS === 'boolean') ? window.CABO_USE_IDS : true;
  const log = (...a)=>{ if (REF.debug) console.log('[Cabo Collection]', ...a); };

  function getParam(name){ try { return new URL(location.href).searchParams.get(name); } catch { return null; } }
  function getCookie(name){ const m = document.cookie.match('(^|;)\\s*'+name+'\\s*=\\s*([^;]+)'); return m ? decodeURIComponent(m.pop()) : null; }
  function hasDesignMode(){ return !!(window.Shopify && Shopify.designMode); }
  function hasRef(){
    if (!DF_ACTIVE && !hasDesignMode()) return false;   // ⬅️ aktif değilse gösterme (designMode önizleme hariç)
    if (window.Shopify && Shopify.designMode) return true;
    return !!getCookie(REF.cookieName);
  }

  function findProductLinks(){ return Array.from(document.querySelectorAll('a.full-unstyled-link')); }
  function toHandle(href){ try{ const url = new URL(href, location.origin); const m = url.pathname.match(/\/products\/([^/?#]+)/i); return m ? decodeURIComponent(m[1]) : null; }catch{ return null; } }
  async function getNumericIdByHandle(handle){ try{ const r = await fetch(`/products/${handle}.js`, { credentials: 'same-origin' }); if (!r.ok) return null; const j = await r.json(); return j?.id || null; }catch{ return null; } }
  function toGid(numericId){ return `gid://shopify/Product/${numericId}`; }
  function injectBadge(cardEl, pct, {preview=false} = {}){ if (!pct || !cardEl) return; if (cardEl.querySelector('.cabo-card-badge')) return;
    const container = cardEl.querySelector('.card__inner') || cardEl; if (!container.style.position) container.style.position = 'relative';
    const el = document.createElement('div'); el.className = 'cabo-card-badge'; el.textContent = `Cabo -%${pct}${preview ? ' (önizleme)' : ''}`; container.appendChild(el); }

  async function enhanceGrid(){
    if (!hasRef()) { log('gate/hasRef=false'); return; }
    if (!USE_IDS)  { log('USE_IDS=false → skip'); return; }
    const links = findProductLinks(); if (!links.length) return;

    const preview = hasDesignMode() && !(getParam(REF.paramName) || getCookie(REF.cookieName));
    for (const a of links) {
      const card = a.closest('.card-wrapper') || a.closest('[id^="product-card"]') || a.parentElement;
      const handle = toHandle(a.getAttribute('href') || ''); if (!card || !handle) continue;
      const id = await getNumericIdByHandle(handle); if (!id) continue;
      const gid = toGid(id);
      const entry = MAP[gid];
      const raw = entry && (entry.discount ?? entry.pct ?? entry.percentage);
      const pct = raw ? Number(String(raw).replace('%','').trim()) : 0;
      if (pct > 0) injectBadge(card, pct, {preview});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enhanceGrid);
  else enhanceGrid();
})();
