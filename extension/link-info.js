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
