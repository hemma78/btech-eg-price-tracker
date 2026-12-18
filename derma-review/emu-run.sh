#!/bin/bash
set -x
export ANDROID_HOME=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH
mkdir -p derma-review/results $HOME/.android/avd
export ANDROID_AVD_HOME=$HOME/.android/avd
cd derma-review
curl -sL -A 'Mozilla/5.0' -o app.xapk 'https://d.apkpure.net/b/XAPK/maaty.edu.derma_cosmetics?version=latest'
ls -lh app.xapk
unzip -o app.xapk
yes | sdkmanager --licenses >/dev/null 2>&1 || true
sdkmanager 'system-images;android-34;google_apis;x86_64' 'platform-tools' 'emulator'
echo no | avdmanager create avd -n review -k 'system-images;android-34;google_apis;x86_64' -d pixel_6 --force
sudo chmod 666 /dev/kvm || true
emulator -avd review -no-window -no-audio -gpu swiftshader_indirect -no-snapshot -wipe-data &
timeout 120 adb wait-for-device || { echo no-device; ls $ANDROID_AVD_HOME; exit 1; }
for i in $(seq 1 60); do
  B=$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
  echo "boot=$B"; [ "$B" = "1" ] && break; sleep 5
done
adb install-multiple -r -g maaty.edu.derma_cosmetics.apk config.en.apk config.mdpi.apk || adb install-multiple -r maaty.edu.derma_cosmetics.apk config.en.apk config.mdpi.apk config.fr.apk
adb shell monkey -p maaty.edu.derma_cosmetics -c android.intent.category.LAUNCHER 1
sleep 30
adb shell uiautomator dump /sdcard/ui.xml; adb pull /sdcard/ui.xml results/ui-home.xml
adb exec-out screencap -p > results/shot-home.png
python3 - <<'PY'
import re,subprocess
x=open('results/ui-home.xml').read()
print('texts:', re.findall(r'text="([^"]+)"',x)[:60])
m=re.search(r'text="Company"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',x)
if m:
    a,b,c,d=map(int,m.groups()); cx,cy=(a+c)//2,(b+d)//2
    print('tap Company',cx,cy); subprocess.run(['adb','shell','input','tap',str(cx),str(cy)])
PY
sleep 20
for i in $(seq -w 0 34); do
  adb exec-out screencap -p > results/shot-company-$i.png
  adb shell input swipe 540 1850 540 450 500
  sleep 1
done
adb shell uiautomator dump /sdcard/ui.xml; adb pull /sdcard/ui.xml results/ui-end.xml
adb exec-out screencap -p > results/shot-end.png
cd ..
git config user.name review-bot; git config user.email review-bot@users.noreply.github.com
git add derma-review/results
git commit -m "derma review results" || echo nothing
git push origin HEAD:derma-review || true
ls -lh derma-review/results | head -50
