// 캡처할 탭 안(확장의 격리된 실행 환경)에서 실행된다. 페이지를 PDF로 찍기 좋게 정리하고 측정값을 돌려준다.
(() => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms)]);
  const changes = [], lazy = [], scroll = {x: scrollX, y: scrollY};
  // 복원(취소 포함)이 먼저 실행되면 남은 준비 단계는 페이지를 바꾸지 않고 멈춘다.
  let addedStyle, mainTarget = null, userScrolled = false, cancelled = false;
  const noteScroll = event => { if (event.isTrusted && (event.type !== 'keydown' || ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))) userScrolled = true; };
  for (const name of ['wheel', 'touchmove', 'keydown']) window.addEventListener(name, noteScroll, {capture: true, passive: true});
  const setStyle = (el, property, value) => {
    const old = el.style.getPropertyValue(property), priority = el.style.getPropertyPriority(property);
    el.style.setProperty(property, value, 'important');
    changes.push({el, property, old, priority, applied: el.style.getPropertyValue(property)});
  };
  const hide = el => setStyle(el, 'display', 'none');
  window.__sunlightRestore = () => {
    cancelled = true;
    addedStyle?.remove();
    for (const {el, property, old, priority, applied} of changes.reverse()) {
      if (el.style.getPropertyValue(property) !== applied || el.style.getPropertyPriority(property) !== 'important') continue;
      if (old) el.style.setProperty(property, old, priority); else el.style.removeProperty(property);
    }
    for (const img of lazy) if (img.getAttribute('loading') === 'eager') img.setAttribute('loading', 'lazy');
    for (const name of ['wheel', 'touchmove', 'keydown']) window.removeEventListener(name, noteScroll, true);
    if (!userScrolled) scrollTo(scroll.x, scroll.y);
    delete window.__sunlightPrepare; delete window.__sunlightStructure; delete window.__sunlightRestore;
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
    while (!cancelled && y < document.documentElement.scrollHeight && Date.now() - started < 25000) {
      y += Math.floor(innerHeight * 0.8);
      scrollTo(0, y);
      await sleep(150);
    }
    if (cancelled) return;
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

  // 그림·표·수식·코드 위치와 위치 기준점(글 블록의 첫 글자)을 문서 좌표(CSS px)로 모은다.
  // PDF 본문 폭에 맞춘 화면에서 불러야 인쇄 배치와 같은 좌표가 된다. 형식은 planning/web-capture.md를 따른다.
  const LIMIT = {elements: 500, anchors: 3000, media: 8, caption: 500, text: 4000};
  const HIDDEN_TEXT = '.katex-mathml, mjx-assistive-mml, .MJX_Assistive_MathML, annotation, annotation-xml, script, style, noscript';
  const clean = text => (text || '').normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u200b-\u200d\ufeff]/g, '');
  const squash = text => (text || '').replace(/\s+/g, ' ').trim();
  const round = v => Math.round(v * 10) / 10;
  function visibleText(el) {
    let text = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {acceptNode: node => node.parentElement?.closest(HIDDEN_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
    while (walker.nextNode()) text += walker.currentNode.data;
    return text;
  }
  window.__sunlightStructure = async ({margin}) => {
    await sleep(300);
    await withTimeout(document.fonts?.ready ?? Promise.resolve(), 2000);
    if (cancelled) return null;
    const root = mainTarget || document.body;
    const shown = el => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; return getComputedStyle(el).visibility !== 'hidden'; };
    const box = rects => {
      const x = Math.min(...rects.map(r => r.left)), y = Math.min(...rects.map(r => r.top));
      return {x: round(x + scrollX), y: round(y + scrollY), w: round(Math.max(...rects.map(r => r.right)) - x), h: round(Math.max(...rects.map(r => r.bottom)) - y)};
    };
    const media = el => ({...box([el.getBoundingClientRect()]), raster: el.localName !== 'svg'});
    const words = (value, max) => { const text = squash(value); return text.length > max ? text.slice(0, max) : text; };
    const elements = [], owners = [];
    const claimed = el => owners.some(nodes => nodes.some(node => node.contains(el)));
    const add = (kind, nodes, extra) => {
      if (elements.length >= LIMIT.elements) return;
      const element = {kind, ...box(nodes.map(node => node.getBoundingClientRect())), ...extra};
      if (typeof element.text === 'string' && element.text.length >= LIMIT.text) element.cut = true;
      elements.push(element); owners.push(nodes);
    };
    const isMath = '.katex, .katex-display, mjx-container, .MathJax, .MathJax_Display, math';
    for (const el of root.querySelectorAll('.katex-display, mjx-container[display="true"], .MathJax_Display, math[display="block"]')) {
      if (!shown(el) || claimed(el) || el.parentElement?.closest(isMath)) continue;
      let tex = '', text;
      if (el.matches('.katex-display')) {
        tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent || '';
        text = el.querySelector('.katex-html')?.textContent || '';
      } else if (el.matches('.MathJax_Display')) {
        const script = el.nextElementSibling;
        if (script?.matches('script[type^="math/tex"]')) tex = script.textContent;
        text = visibleText(el);
      } else if (el.matches('math')) {
        tex = el.getAttribute('alttext') || el.querySelector('annotation[encoding="application/x-tex"]')?.textContent || '';
        text = visibleText(el);
      } else text = visibleText(el);
      add('equation', [el], {tex: words(tex, LIMIT.text), text: words(text, LIMIT.text)});
    }
    for (const el of root.querySelectorAll('pre')) {
      if (shown(el) && !claimed(el)) add('code', [el], {text: words(el.textContent, LIMIT.text)});
    }
    for (const el of root.querySelectorAll('table')) {
      if (!shown(el) || claimed(el) || el.parentElement?.closest('table') || el.querySelector('pre')) continue;
      // 표만 담은 figure는 캡션까지 표 영역으로 본다.
      const figure = el.closest('figure');
      const wrapped = figure && root.contains(figure) && !claimed(figure) && figure.querySelectorAll('table').length === 1 && !figure.querySelector('img, canvas, svg, video');
      const caption = el.querySelector('caption')?.textContent || (wrapped ? figure.querySelector('figcaption')?.textContent : '') || '';
      add('table', [wrapped ? figure : el], {caption: words(caption, LIMIT.caption), text: words(visibleText(wrapped ? figure : el), LIMIT.text)});
    }
    const mediaOf = scope => [...scope.querySelectorAll('img, canvas, svg, video')].filter(m => shown(m) && !m.parentElement?.closest('svg') && !m.closest(`${isMath}, button`));
    for (const el of root.querySelectorAll('figure')) {
      if (!shown(el) || claimed(el) || owners.some(nodes => nodes.some(node => el.contains(node)))) continue;
      const items = mediaOf(el).filter(m => { const r = m.getBoundingClientRect(); return r.width >= 24 && r.height >= 24; });
      if (!items.length) continue;
      const caption = el.querySelector('figcaption')?.textContent || items.find(m => m.alt)?.alt || '';
      add('figure', [el], {caption: words(caption, LIMIT.caption), media: items.slice(0, LIMIT.media).map(media)});
    }
    // figure 밖의 큰 그림. 바로 다음 블록이 "Figure 1"처럼 시작하는 짧은 문단이면 캡션으로 함께 묶는다.
    for (const el of mediaOf(root)) {
      if (claimed(el) || el.closest('figure, nav')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 50) continue;
      let block = el;
      while (block.parentElement && block.parentElement !== root && !squash(block.parentElement.textContent)) block = block.parentElement;
      const next = block.nextElementSibling, label = squash(next?.textContent);
      const captioned = next && shown(next) && label.length <= LIMIT.caption && /^(fig(ure)?\.?|그림)\s*\d+/i.test(label);
      add('figure', captioned ? [el, next] : [el], {caption: words(captioned ? label : el.alt || el.getAttribute('aria-label') || '', LIMIT.caption), media: [media(el)]});
    }
    const anchors = [], seen = new Map();
    // node의 offset 글자에서 시작하는 기준점. 이어지는 글자를 16자까지 모으고, stop 문자(코드 줄바꿈)에서 멈춘다.
    const anchorAt = (walker, node, offset, owner, stop) => {
      let key = '', current = node, from = offset;
      for (;;) {
        let data = current.data.slice(from);
        const end = stop ? data.indexOf(stop) : -1;
        if (end >= 0) data = data.slice(0, end);
        key += clean(data);
        if (end >= 0 || key.length >= 16 || !walker.nextNode()) break;
        current = walker.currentNode; from = 0;
      }
      key = key.slice(0, 16);
      if (key.length < 8) return;
      const range = document.createRange();
      range.setStart(node, offset); range.setEnd(node, Math.min(node.data.length, offset + 1));
      const rect = range.getClientRects()[0];
      if (!rect || rect.height <= 0) return;
      const point = {k: key, x: round(rect.left + scrollX), y: round(rect.top + scrollY), h: round(rect.height), o: owner};
      // 겹친 블록(li 안의 p)은 같은 자리이므로 하나만 둔다. 같은 글자가 다른 자리에도 있으면 기준점으로 쓰지 않는다.
      const same = seen.get(key) || [];
      if (same.some(a => Math.abs(a.x - point.x) < 2 && Math.abs(a.y - point.y) < 2)) return;
      same.push(point); seen.set(key, same); anchors.push(point);
    };
    const textWalker = el => document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {acceptNode: node => node.parentElement?.closest(HIDDEN_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
    for (const el of root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, td, th, figcaption, dt, dd, pre')) {
      if (!shown(el) || anchors.length >= LIMIT.anchors * 2) continue;
      const owner = owners.findIndex(nodes => nodes.some(node => node.contains(el)));
      if (el.localName === 'pre') {
        // 코드 블록은 한 페이지를 채우기도 하므로 줄마다 기준점을 둔다.
        const starts = [], walker = textWalker(el);
        let lineStart = true;
        while (walker.nextNode()) {
          const node = walker.currentNode;
          for (let i = 0; i < node.data.length; i++) {
            const c = node.data[i];
            if (c === '\n') lineStart = true;
            else if (lineStart && /\S/.test(c)) { starts.push([node, i]); lineStart = false; }
          }
        }
        for (const [node, offset] of starts) {
          const walker = textWalker(el);
          walker.currentNode = node;
          anchorAt(walker, node, offset, owner, '\n');
        }
        continue;
      }
      const walker = textWalker(el);
      while (walker.nextNode()) {
        const offset = walker.currentNode.data.search(/\S/);
        if (offset >= 0) { anchorAt(walker, walker.currentNode, offset, owner); break; }
      }
    }
    return {version: 1, width: document.documentElement.clientWidth, margin, anchors: anchors.filter(a => seen.get(a.k).length === 1).slice(0, LIMIT.anchors), elements};
  };

  window.__sunlightPrepare = async ({scope}) => {
    await scrollThrough();
    const content = await contentHash();
    if (cancelled) return {cancelled: true};
    const main = scope === 'main' ? findMain() : null;
    const target = main?.target || null;
    mainTarget = target;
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
        // 제목 배너 안에서 가로로 놓인 항목(버튼 줄 등)이 몇 번 줄바꿈되는지 줄이기 전에 잰다.
        let banner = null;
        for (let el = body; el !== target && !banner; el = el.parentElement) banner = [...el.parentElement.children].find(sibling => sibling !== el && sibling.contains(h1)) || null;
        const breaks = el => { let n = 0, prev = null; for (const child of el.children) { const r = child.getBoundingClientRect(); if (!r.width || !r.height) continue; if (prev && r.top >= prev.bottom - 1) n++; prev = r; } return n; };
        const rows = banner ? [banner, ...banner.querySelectorAll('*')].filter(el => el.children.length > 1) : [];
        const before = rows.map(breaks), fullWidth = originalWidth;
        originalWidth = textWidth;
        setStyle(body, 'display', 'block');
        for (let el = body; el !== target; el = el.parentElement) {
          for (const sibling of el.parentElement.children) {
            const heading = sibling.querySelector('h2, h3')?.textContent.trim() || '';
            if (sibling !== el && !sibling.contains(h1) && (sibling.matches('nav, aside, [role=navigation], [role=complementary]') || /^(더 읽어보기|관련 글|related (articles|posts)|read more)$/i.test(heading))) hide(sibling);
          }
          if (el.parentElement !== target) setStyle(el.parentElement, 'display', 'block');
        }
        // 본문 폭에서 배너 항목이 접히면, 접히지 않는 가장 좁은 폭(원래 폭 이하)까지 넓힌다.
        const saved = [target.style.getPropertyValue('max-width'), target.style.getPropertyPriority('max-width')];
        const broken = width => { target.style.setProperty('max-width', `${width}px`, 'important'); return rows.some((el, i) => breaks(el) > before[i]); };
        if (rows.length && broken(textWidth) && !broken(fullWidth)) {
          let low = textWidth, high = fullWidth;
          while (high - low > 4) { const mid = Math.round((low + high) / 2); if (broken(mid)) low = mid; else high = mid; }
          originalWidth = high;
        }
        if (saved[0]) target.style.setProperty('max-width', ...saved); else target.style.removeProperty('max-width');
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
      pre, pre code { white-space: pre-wrap !important; overflow-wrap: anywhere; }
      html { scrollbar-width: none !important; }
      ::-webkit-scrollbar { display: none !important; }`;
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
