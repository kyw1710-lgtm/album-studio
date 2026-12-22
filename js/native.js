// 안드로이드 앱(Capacitor)일 때만 쓰는 기능: 파일 저장·공유, 광고, 광고 개인정보 동의.
// 웹사이트(PWA)에서는 아무것도 하지 않는다.
import { ADS } from './ads-config.js';

const cap = window.Capacitor;
export const isNative = !!cap?.isNativePlatform?.();
const call = (plugin, method, opts = {}) => cap.nativePromise(plugin, method, opts);

// ── 파일 ──
async function blobToBase64Chunks(blob, size = 3 * 1024 * 1024) {
  const out = [];
  for (let i = 0; i < blob.size; i += size) {
    const buf = new Uint8Array(await blob.slice(i, i + size).arrayBuffer());
    let bin = '';
    for (let j = 0; j < buf.length; j += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(j, j + 0x8000));
    out.push(btoa(bin));
  }
  return out.length ? out : [''];
}
async function writeFile(blob, path, directory) {
  const chunks = await blobToBase64Chunks(blob);
  await call('Filesystem', 'writeFile', { path, data: chunks[0], directory, recursive: true });
  for (let i = 1; i < chunks.length; i++) await call('Filesystem', 'appendFile', { path, data: chunks[i], directory });
  return (await call('Filesystem', 'getUri', { path, directory })).uri;
}

/** 파일을 폰의 "문서/AlbumStudio" 폴더에 저장. 저장한 위치를 돌려준다. */
export async function saveFile(blob, name) {
  const path = `AlbumStudio/${name}`;
  try {
    await writeFile(blob, path, 'DOCUMENTS');
    return `Documents/${path}`;
  } catch {
    // 저장소에 못 쓰면 공유 창으로 (드라이브·파일 앱·메신저로 보낼 수 있음)
    await shareFile(blob, name);
    return null;
  }
}

/** 다른 앱으로 보내기 (드라이브, 메신저, 이메일…) */
export async function shareFile(blob, name, title) {
  const uri = await writeFile(blob, `share/${name}`, 'CACHE');
  await call('Share', 'share', { title: title || name, files: [uri], dialogTitle: title || name }).catch(() => {});
}

// ── 광고 ──
let adsReady = false, lastInter = Date.now(), interLoaded = false;
let privacyRequired = false;
const setAdHeight = h => document.documentElement.style.setProperty('--ad-h', `${Math.round(h || 0)}px`);

async function loadInterstitial() {
  try { await call('AdMob', 'prepareInterstitial', { adId: ADS.interstitial, isTesting: ADS.testing }); interLoaded = true; }
  catch { interLoaded = false; }
}

/** 재생·녹음 중 화면이 꺼지지 않게 (앱의 웹뷰에는 웹 표준 기능이 없다) */
export const keepAwake = on => call('KeepAwake', 'set', { on }).catch(() => {});

// 뒤로 가기: 열린 창이 있으면 닫고, 첫 화면이면 앱을 내린다 (만들던 노래는 그대로)
if (isNative) {
  cap.addListener('App', 'backButton', e => {
    if (e.canGoBack && history.state?.layer) history.back();
    else call('App', 'minimizeApp').catch(() => {});
  });
}

let bannerOn = true;
const showBanner = () => call('AdMob', 'showBanner', { adId: ADS.banner, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0, isTesting: ADS.testing });

// 배너 폭은 띄울 때 정해지므로, 화면을 돌리면(가로 ↔ 세로) 새 폭으로 다시 띄운다. 안 그러면 광고가 잘린다
function watchWidth() {
  let shown = window.innerWidth, timer = 0;
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (window.innerWidth === shown || !bannerOn) return;
      shown = window.innerWidth;
      try {
        await call('AdMob', 'removeBanner', {});
        setAdHeight(0);
        await showBanner();
      } catch (e) { console.warn('banner', e); }
      check(); // 그사이 또 돌렸으면 한 번 더
    }, 500);
  };
  window.addEventListener('resize', check);
  recheckBanner = check;
}
let recheckBanner = null;

let adTries = 0;
export async function initAds() {
  if (!isNative || adsReady) return;
  try {
    // 유럽 등 동의가 필요한 지역이면 구글 동의 창을 먼저 보여준다 (UMP)
    let info = await call('AdMob', 'requestConsentInfo', {});
    if (info.isConsentFormAvailable && info.status === 'REQUIRED') info = await call('AdMob', 'showConsentForm', {});
    privacyRequired = info.privacyOptionsRequirementStatus === 'REQUIRED';
    if (!info.canRequestAds) return;
    await call('AdMob', 'initialize', { initializeForTesting: ADS.testing });
    adsReady = true;
    cap.addListener('AdMob', 'bannerAdSizeChanged', s => setAdHeight(s.height));
    cap.addListener('AdMob', 'interstitialAdDismissed', () => { interLoaded = false; loadInterstitial(); });
    await showBanner();
    watchWidth();
    loadInterstitial();
  } catch (e) {
    console.warn('ads', e);
    // 인터넷이 없을 때 앱을 켰어도 나중에 다시 시도
    if (++adTries < 5) setTimeout(initAds, 60000 * adTries);
  }
}

/** 큰 작업(내보내기)이 끝난 뒤에만, 4분에 한 번 이하로 */
export async function maybeInterstitial() {
  if (!adsReady || !interLoaded || Date.now() - lastInter < ADS.interstitialEveryMs) return;
  lastInter = Date.now();
  try { await call('AdMob', 'showInterstitial', {}); } catch {}
}

/** 녹음처럼 화면을 넓게 써야 할 때 배너 숨기기 */
export function bannerVisible(on) {
  if (!adsReady) return;
  bannerOn = on;
  call('AdMob', on ? 'resumeBanner' : 'hideBanner', {}).catch(() => {});
  if (on) recheckBanner?.(); // 숨긴 사이에 화면을 돌렸을 수 있다
  if (!on) setAdHeight(0);
}

export const needsPrivacyOptions = () => isNative && privacyRequired;
export const showPrivacyOptions = () => call('AdMob', 'showPrivacyOptionsForm', {}).catch(() => {});

export const PRIVACY_URL = 'https://kyw1710-lgtm.github.io/album-studio/privacy.html';
export function openUrl(url) { window.open(url, '_blank'); }
