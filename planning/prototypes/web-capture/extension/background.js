// 캡처 흐름: 페이지 정리(page.js) → 디버거 연결 → 화면용 CSS로 PDF 생성 → 다운로드·기록 → 탭 새로고침으로 원상 복구.
const MARGIN_IN = 0.4;

async function capture(tabId, {scope = 'main', width = 'content', ratio = '1.414', download = true} = {}) {
  const started = Date.now();
  await chrome.scripting.executeScript({target: {tabId}, files: ['Readability.js', 'page.js']});
  const [{result: info}] = await chrome.scripting.executeScript({target: {tabId}, func: options => window.__sunlightPrepare(options), args: [{scope}]});
  const debuggee = {tabId};
  await chrome.debugger.attach(debuggee, '1.3');
  let pdf, layoutPx, paperWidth, paperHeight;
  try {
    const send = (method, params) => chrome.debugger.sendCommand(debuggee, method, params);
    await send('Emulation.setEmulatedMedia', {media: 'screen'});
    // 인쇄 레이아웃 폭(CSS px) = 용지 폭 - 좌우 여백. 본문 폭이면 본문 영역 폭에 32px 여유를 둔다.
    layoutPx = width === 'screen' || info.scopeUsed === 'full' ? info.viewportWidth : Math.min(info.viewportWidth, Math.ceil(info.targetWidth) + 32);
    paperWidth = layoutPx / 96 + 2 * MARGIN_IN;
    if (ratio === 'single') {
      // 한 장짜리: 인쇄 폭으로 레이아웃을 맞춘 뒤 문서 높이를 잰다.
      await send('Emulation.setDeviceMetricsOverride', {width: layoutPx, height: info.viewportHeight, deviceScaleFactor: 1, mobile: false});
      const {result} = await send('Runtime.evaluate', {expression: 'Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)', returnByValue: true});
      await send('Emulation.clearDeviceMetricsOverride');
      paperHeight = result.value / 96 + 2 * MARGIN_IN + 0.2;
    } else paperHeight = paperWidth * Number(ratio);
    pdf = (await send('Page.printToPDF', {
      printBackground: true, displayHeaderFooter: false, preferCSSPageSize: false,
      paperWidth, paperHeight, marginTop: MARGIN_IN, marginBottom: MARGIN_IN, marginLeft: MARGIN_IN, marginRight: MARGIN_IN,
    })).data;
  } finally {
    await chrome.debugger.detach(debuggee).catch(() => {});
  }
  const {captures = []} = await chrome.storage.local.get('captures');
  const previous = captures.filter(c => c.canonical === info.canonical).at(-1);
  const record = {
    time: new Date().toISOString(), ...info, options: {scope, width, ratio},
    layoutPx, paperWidthIn: +paperWidth.toFixed(2), paperHeightIn: +paperHeight.toFixed(2),
    bytes: Math.floor(pdf.length * 3 / 4), ms: Date.now() - started,
    sameHashAsPrevious: previous ? previous.hash === info.hash : null,
  };
  captures.push(record);
  await chrome.storage.local.set({captures});
  if (download) {
    const host = new URL(info.url).hostname.replace(/^www\./, '');
    const stamp = record.time.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    record.filename = `sunlight-capture/${host}_${stamp}_${scope}-${width}-${ratio}.pdf`;
    await chrome.downloads.download({url: `data:application/pdf;base64,${pdf}`, filename: record.filename, conflictAction: 'uniquify'});
  }
  await chrome.tabs.reload(tabId);
  return download ? {record} : {record, pdf};
}

// 확장의 서버 요청에 SameSite=Lax 세션 쿠키가 실리는지 확인한다(echo-server.mjs와 함께 사용).
async function cookieCheck(base) {
  const result = {};
  for (const method of ['GET', 'POST']) {
    try {
      const response = await fetch(`${base}/check`, {method, credentials: 'include'});
      result[method] = {status: response.status, ...(await response.json())};
    } catch (error) { result[method] = {error: String(error)}; }
  }
  return result;
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const job = message.type === 'capture' ? capture(message.tabId, message.options) : message.type === 'cookie' ? cookieCheck(message.base) : null;
  if (!job) return false;
  job.then(result => reply({ok: true, result}), error => reply({ok: false, error: String(error?.message || error)}));
  return true;
});
