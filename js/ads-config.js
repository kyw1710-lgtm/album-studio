// 광고 설정 (안드로이드 앱에서만 쓰임, 웹사이트에는 광고 없음)
// ⚠ 지금은 구글이 공개한 "테스트 광고" 번호예요. 수익이 나지 않아요.
// AdMob(https://admob.google.com)에서 앱과 광고 단위를 만든 뒤 아래 두 번호를 바꾸고,
// app/android/app/src/main/AndroidManifest.xml 의 APPLICATION_ID 도 내 앱 ID로 바꾸세요.
export const ADS = {
  testing: true,
  banner: 'ca-app-pub-3940256099942544/9214589741',        // 적응형 배너 (테스트)
  interstitial: 'ca-app-pub-3940256099942544/1033173712',  // 전면 광고 (테스트)
  interstitialEveryMs: 4 * 60 * 1000,                      // 전면 광고는 최소 4분 간격, 내보내기가 끝났을 때만
};
