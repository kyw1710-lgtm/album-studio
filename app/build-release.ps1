# 플레이 스토어에 올릴 AAB(앱 번들) 만들기
# 처음 한 번: 서명 키를 직접 만드세요 (비밀번호는 본인만 알고 잊지 마세요. 잃어버리면 앱 업데이트가 어려워져요)
#   & "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
# 그 다음 app\keystore.properties 파일을 만들고 4줄을 적으세요:
#   storeFile=upload.jks
#   storePassword=비밀번호
#   keyAlias=upload
#   keyPassword=비밀번호
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path "$PSScriptRoot\keystore.properties")) { Write-Host "keystore.properties 가 없어요. 위 안내대로 먼저 서명 키를 만드세요."; exit 1 }
Push-Location $PSScriptRoot
node build-www.mjs; npx cap sync android
Pop-Location
subst Q: $root 2>$null
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
Push-Location Q:\app\android
.\gradlew.bat bundleRelease
Pop-Location
Write-Host "완성: app\android\app\build\outputs\bundle\release\app-release.aab"
