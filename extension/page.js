// 캡처할 탭 안(확장의 격리된 실행 환경)에서 실행된다. 페이지를 PDF로 찍기 좋게 정리하고 측정값을 돌려준다.
(() => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms)]);
  const changes = [], lazy = [], scroll = {x: scrollX, y: scrollY};
  let addedStyle, userScrolled = false;
  const noteScroll = event => { if (event.isTrusted && (event.type !== 'keydown' || ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))) userScrolled = true; };
  for (const name of ['wheel', 'touchmove', 'keydown']) window.addEventListener(name, noteScroll, {capture: true, passive: true});
  const setStyle = (el, property, value) => {
    const old = el.style.getPropertyValue(property), priority = el.style.getPropertyPriority(property);
    el.style.setProperty(property, value, 'important');
    changes.push({el, property, old, priority, applied: el.style.getPropertyValue(property)});
  };
  const hide = el => setStyle(el, 'display', 'none');
  window.__sunlightRestore = () => {
    addedStyle?.remove();
    for (const {el, property, old, priority, applied} of changes.reverse()) {
      if (el.style.getPropertyValue(property) !== applied || el.style.getPropertyPriority(property) !== 'important') continue;
      if (old) el.style.setProperty(property, old, priority); else el.style.removeProperty(property);
    }
    for (const img of lazy) if (img.getAttribute('loading') === 'eager') img.setAttribute('loading', 'lazy');
    for (const name of ['wheel', 'touchmove', 'keydown']) window.removeEventListener(name, noteScroll, true);
    if (!userScrolled) scrollTo(scroll.x, scroll.y);
    delete window.__sunlightPrepare; delete window.__sunlightRestore;
  };
  const describe = el => el ? el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : '') : null;

  function canonicalUrl() {
    const raw = document.querySelector('link[rel=canonical]')?.href || document.querySelector('meta[property="og:url"]')?.content || location.href;
    try {
      const url = new URL(raw, location.href);
      url.hash = '';
      for (const key of [...url.searchParams.keys()]) if (key.startsWith('utm_')) url.searchParams.delete(key);
      return url.href;
    } catch { return location.href; }
  }

  // 늦게 불러오는 이미지를 불러오려고 끝까지 내려갔다가 맨 위로 돌아온다.
  async function scrollThrough() {
    for (const img of document.querySelectorAll('img[loading=lazy]')) { lazy.push(img); img.loading = 'eager'; }
    const started = Date.now();
    let y = 0;
    while (y < document.documentElement.scrollHeight && Date.now() - started < 25000) {
      y += Math.floor(innerHeight * 0.8);
      scrollTo(0, y);
      await sleep(150);
    }
    scrollTo(0, 0);
    await sleep(300);
    const pending = [...document.images].filter(img => !img.complete).map(img => new Promise(resolve => { img.addEventListener('load', resolve, {once: true}); img.addEventListener('error', resolve, {once: true}); }));
    await withTimeout(Promise.all(pending), 8000);
    await withTimeout(document.fonts?.ready ?? Promise.resolve(), 5000);
  }

  // 본문 텍스트 해시: 페이지 전체 글자가 아니라 Readability가 뽑은 본문만 정규화해 해시한다.
  async function contentHash() {
    let article = null;
    try { article = new Readability(document.cloneNode(true)).parse(); } catch {}
    const text = (article?.textContent || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const digest = text ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)) : null;
    return {
      hash: digest ? [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('') : '',
      textLength: text.length,
      title: document.querySelector('meta[property="og:title"]')?.content || article?.title || document.title,
      siteName: document.querySelector('meta[property="og:site_name"]')?.content || location.hostname,
    };
  }

  // 제목과 충분한 본문을 함께 담는 가장 안쪽 요소를 우선한다.
  function findMain() {
    const paragraphs = [...document.querySelectorAll('p')].filter(p => p.offsetParent !== null && p.textContent.trim().length > 40);
    const total = paragraphs.reduce((n, p) => n + p.textContent.length, 0);
    if (!total) return null;
    const textIn = el => paragraphs.reduce((n, p) => n + (el.contains(p) ? p.textContent.length : 0), 0);
    const h1 = [...document.querySelectorAll('h1')].find(h => h.offsetParent !== null && h.textContent.trim());
    let target = h1;
    while (target && target !== document.body && textIn(target) < total * 0.6) target = target.parentElement;
    if (!target || target === document.body || target === document.documentElement) target = null;
    target ||= [...document.querySelectorAll('article, main, [role=main]')]
      .map(el => ({el, len: textIn(el)})).filter(c => c.len >= total * 0.6)
      .sort((a, b) => a.len - b.len || b.el.contains(a.el) - a.el.contains(b.el))[0]?.el;
    if (!target) {
      const score = new Map();
      for (const p of paragraphs) {
        let el = p.parentElement;
        for (const weight of [1, 0.5, 0.25]) { if (!el) break; score.set(el, (score.get(el) || 0) + p.textContent.length * weight); el = el.parentElement; }
      }
      target = [...score].sort((a, b) => b[1] - a[1])[0][0];
      while (target.parentElement && target.parentElement !== document.body && textIn(target) < total * 0.6) target = target.parentElement;
    }
    // 글 제목(h1)이 본문 요소 밖에 있으면 둘의 공통 조상까지 넓힌다. body까지 올라가면 제목은 빠진다.
    let titleIncluded = Boolean(h1 && target.contains(h1));
    if (h1 && !titleIncluded) {
      let common = target;
      while (common && !common.contains(h1)) common = common.parentElement;
      if (common && common !== document.body && common !== document.documentElement) { target = common; titleIncluded = true; }
    }
    return {target, titleIncluded};
  }

  window.__sunlightPrepare = async ({scope}) => {
    await scrollThrough();
    const content = await contentHash();
    const main = scope === 'main' ? findMain() : null;
    const target = main?.target || null;
    let originalWidth = target?.getBoundingClientRect().width;
    if (target) {
      const paragraphs = [...target.querySelectorAll('p')].filter(p => p.offsetParent !== null && p.textContent.trim().length > 40);
      const h1 = target.querySelector('h1');
      const widths = paragraphs.map(p => p.getBoundingClientRect().width).filter(w => w > 200).sort((a, b) => a - b);
      const textWidth = widths[Math.floor(widths.length / 2)];
      let body = paragraphs.reduce((best, p) => !best || p.textContent.length > best.textContent.length ? p : best, null);
      while (body && body !== target && paragraphs.some(p => !body.contains(p))) body = body.parentElement;
      // 제목 배너와 그리드 본문이 분리된 넓은 페이지는 본문을 한 열로 만든다.
      if (body && body !== target && h1 && !body.contains(h1) && textWidth && originalWidth > textWidth * 1.4) {
        originalWidth = textWidth;
        setStyle(body, 'display', 'block');
        for (let el = body; el !== target; el = el.parentElement) {
          for (const sibling of el.parentElement.children) {
            const heading = sibling.querySelector('h2, h3')?.textContent.trim() || '';
            if (sibling !== el && !sibling.contains(h1) && (sibling.matches('nav, aside, [role=navigation], [role=complementary]') || /^(더 읽어보기|관련 글|related (articles|posts)|read more)$/i.test(heading))) hide(sibling);
          }
          if (el.parentElement !== target) setStyle(el.parentElement, 'display', 'block');
        }
      }
    }
    let hiddenFixed = 0, unstuck = 0, hiddenSiblings = 0;
    // 고정 요소는 모든 페이지에 반복되므로 숨기고, sticky 요소는 제자리에 둔다. 본문을 감싼 요소는 건드리지 않는다.
    for (const el of document.querySelectorAll('body *')) {
      const position = getComputedStyle(el).position;
      if (position === 'fixed' && !(target && el.contains(target))) { hide(el); hiddenFixed++; }
      else if (position === 'sticky') { setStyle(el, 'position', 'static'); unstuck++; }
    }
    if (target) {
      setStyle(target, 'max-width', `${originalWidth}px`);
      setStyle(target, 'box-sizing', 'border-box');
      for (let el = target; el.parentElement && el !== document.body; el = el.parentElement) {
        for (const sibling of el.parentElement.children) {
          if (sibling !== el && !['SCRIPT', 'STYLE', 'LINK', 'META'].includes(sibling.tagName)) { hide(sibling); hiddenSiblings++; }
        }
        setStyle(el.parentElement, 'overflow', 'visible');
        setStyle(el.parentElement, 'height', 'auto');
        // 사라진 탐색 메뉴를 위해 남겨 둔 상위 레이아웃의 빈 공간을 없앤다.
        if (el.parentElement !== document.body && el.parentElement !== document.documentElement) {
          for (const [property, value] of Object.entries({display: 'block', width: 'auto', 'max-width': 'none', 'margin-inline': '0', 'padding-inline': '0'})) {
            setStyle(el.parentElement, property, value);
          }
        }
      }
    }
    const style = document.createElement('style');
    style.textContent = `
      html, body { height: auto !important; overflow: visible !important; }
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      img, figure, picture, svg, video, table, pre, blockquote, .katex-display, mjx-container[display="true"] { break-inside: avoid; }
      pre, pre code { white-space: pre-wrap !important; overflow-wrap: anywhere; }`;
    document.head.append(style);
    addedStyle = style;
    await sleep(300);
    return {
      url: location.href,
      canonical: canonicalUrl(),
      ...content,
      scopeUsed: target ? 'main' : 'full',
      target: describe(target),
      titleIncluded: target ? main.titleIncluded : true,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      targetWidth: target ? target.getBoundingClientRect().width : innerWidth,
      hiddenFixed, unstuck, hiddenSiblings,
    };
  };
})();
