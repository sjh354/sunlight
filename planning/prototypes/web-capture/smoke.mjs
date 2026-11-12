// 확장을 headless Chromium에 로드해 주소들을 캡처하고 쿠키 확인까지 실행한다. 사용자의 Chrome 확인을 대신하지 않는다.
// 사용: node planning/prototypes/web-capture/smoke.mjs <출력 폴더> <주소>...   (CAPTURE_OPTIONS='{"scope":"full"}'로 옵션 지정)
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const extension = join(here, 'extension');
const [out, ...urls] = process.argv.slice(2);
if (!out) throw new Error('출력 폴더를 지정하세요.');
mkdirSync(out, {recursive: true});
const options = {download: false, ...JSON.parse(process.env.CAPTURE_OPTIONS || '{}')};

const echo = spawn(process.execPath, [join(here, 'echo-server.mjs')], {stdio: 'inherit'});
const profile = mkdtempSync(join(tmpdir(), 'capture-'));
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: {width: 1280, height: 900},
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const results = [];
  for (const url of urls) {
    const page = await context.newPage();
    try {
      await page.goto(url, {waitUntil: 'load', timeout: 60000});
      await page.waitForTimeout(1500);
      const {record, pdf} = await worker.evaluate(async ({url, options}) => {
        const tab = (await chrome.tabs.query({})).find(t => t.url === url);
        return capture(tab.id, options);
      }, {url: page.url(), options});
      const file = join(out, `${new URL(url).hostname.replace(/^www\./, '')}.pdf`);
      writeFileSync(file, Buffer.from(pdf, 'base64'));
      results.push({file, ...record});
      console.log('captured', url, record.scopeUsed, record.target, `${Math.round(record.bytes / 1024)}KB`, `${record.ms}ms`);
    } catch (error) {
      results.push({url, error: String(error?.message || error)});
      console.log('failed', url, String(error?.message || error));
    } finally { await page.close(); }
  }
  const echoPage = await context.newPage();
  await echoPage.goto('http://127.0.0.1:8787/');
  const cookie = await worker.evaluate(() => cookieCheck('http://127.0.0.1:8787'));
  console.log('cookie check', JSON.stringify(cookie));
  writeFileSync(join(out, 'results.json'), JSON.stringify({results, cookie}, null, 2));
} finally {
  await context.close();
  echo.kill();
  rmSync(profile, {recursive: true, force: true});
}
