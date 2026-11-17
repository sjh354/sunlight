// 탭 안(확장의 격리된 실행 환경)에서 실행된다. 웹 캡처와 `링크만 저장`이 같은 규칙으로 문서 주소를 정한다.
// 주소: link[rel=canonical], og:url, 현재 주소 순으로 고르고 `#` 뒤와 utm_* 매개변수를 지운다. 페이지를 바꾸지 않는다.
window.__sunlightLinkInfo = () => {
  const raw = document.querySelector('link[rel=canonical]')?.href || document.querySelector('meta[property="og:url"]')?.content || location.href;
  let url = location.href;
  try {
    const parsed = new URL(raw, location.href);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) if (key.startsWith('utm_')) parsed.searchParams.delete(key);
    url = parsed.href;
  } catch {}
  return {
    url,
    title: document.querySelector('meta[property="og:title"]')?.content || document.title,
    siteName: document.querySelector('meta[property="og:site_name"]')?.content || location.hostname,
  };
};
