# Добавляет в AndroidManifest разрешения и запрос к службе распознавания речи.
import re, sys
p = 'android/app/src/main/AndroidManifest.xml'
s = open(p, encoding='utf-8').read()
perms = ['RECORD_AUDIO', 'POST_NOTIFICATIONS', 'SCHEDULE_EXACT_ALARM', 'USE_EXACT_ALARM', 'VIBRATE', 'WAKE_LOCK', 'RECEIVE_BOOT_COMPLETED', 'INTERNET']
add = ''
for x in perms:
    line = f'<uses-permission android:name="android.permission.{x}" />'
    if f'android.permission.{x}"' not in s: add += '    ' + line + '\n'
add += '    <queries>\n        <intent><action android:name="android.speech.RecognitionService" /></intent>\n    </queries>\n'
s = s.replace('</manifest>', add + '</manifest>')
open(p, 'w', encoding='utf-8').write(s)
print(s)
