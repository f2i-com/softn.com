// Local SDK tools only. Compile and sign a single-use WebView harness for a
// dedicated disposable API 36 AVD. Never target a physical or personal device.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { zipSync, unzipSync } from 'fflate'
import assert from 'node:assert/strict'

const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  join(process.env.LOCALAPPDATA, 'Android/Sdk')
const jbr = process.env.JBR_HOME || 'C:/Program Files/Android/Android Studio/jbr'
const serial = process.env.DEEP_SHIFT_TEST_AVD
const name = 'com.softn.deepshift.localtest'
const tools = join(sdk, 'build-tools/35.0.0')
const android = join(sdk, 'platforms/android-36/android.jar')
const work = resolve('dist/android-build')
const run = (path, ...args) =>
  execFileSync(path, args, { windowsHide: true, timeout: 60000, maxBuffer: 20 * 1024 * 1024 })
const java = (...args) => run(join(jbr, 'bin/java.exe'), ...args)
export const adb = (...args) => {
  assert.equal(
    serial,
    'emulator-5582',
    'Set DEEP_SHIFT_TEST_AVD=emulator-5582 only on the disposable DeepShiftLocal AVD',
  )
  return run(join(sdk, 'platform-tools/adb.exe'), '-s', serial, ...args)
}
export function setup() {
  assert.equal(adb('emu', 'avd', 'name').toString().split(/\r|\n/)[0], 'DeepShiftLocal')
  assert.equal(adb('shell', 'getprop', 'ro.build.version.sdk').toString().trim(), '36')
  assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu').toString().trim(), '1')
  mkdirSync(work, { recursive: true })
  const apk = join(work, 'test.apk')
  const intermediate = join(work, 'intermediate.apk')
  run(
    join(tools, 'aapt2.exe'),
    'link',
    '--manifest',
    'tests/android/AndroidManifest.xml',
    '-I',
    android,
    '-o',
    intermediate,
  )
  const out = join(work, 'classes')
  mkdirSync(out, { recursive: true })
  run(
    join(jbr, 'bin/javac.exe'),
    '--release',
    '11',
    '-classpath',
    android,
    '-d',
    out,
    'tests/android/Smoke.java',
  )
  const classes = join(out, ...name.split('.'))
  java(
    '-cp',
    join(tools, 'lib/d8.jar'),
    'com.android.tools.r8.D8',
    '--min-api',
    '30',
    '--lib',
    android,
    '--output',
    work,
    ...readdirSync(classes)
      .filter((p) => p.endsWith('.class'))
      .map((p) => join(classes, p)),
  )
  const files = unzipSync(readFileSync(intermediate))
  files['classes.dex'] = readFileSync(join(work, 'classes.dex'))
  files['assets/DeepShift.softn'] = globalThis.profileBuffer || readFileSync('dist/DeepShift.softn')
  console.log(
    'DeepShift.softn SHA-256',
    createHash('sha256').update(files['assets/DeepShift.softn']).digest('hex'),
  )
  writeFileSync(intermediate, zipSync(files, { level: 0 }))
  run(join(tools, 'zipalign.exe'), '-f', '4', intermediate, apk)
  const keystore = join(work, 'debug.jks')
  if (!existsSync(keystore))
    run(
      join(jbr, 'bin/keytool.exe'),
      '-genkeypair',
      '-keystore',
      keystore,
      '-alias',
      'debug',
      '-keyalg',
      'RSA',
      '-dname',
      'CN=Disposable Test',
      '-validity',
      '90',
      '-storepass',
      'android',
      '-keypass',
      'android',
    )
  java(
    '-jar',
    join(tools, 'lib/apksigner.jar'),
    'sign',
    '--ks',
    keystore,
    '--ks-pass',
    'pass:android',
    apk,
  )
  console.log(adb('install', '-r', apk).toString())
  adb('reverse', 'tcp:1420', 'tcp:1420')
  adb('shell', 'am', 'start', '-W', '-S', '-n', name + '/.Smoke')
  const pid = adb('shell', 'pidof', name).toString().trim()
  assert.match(pid, /^\d+$/)
  return adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
    .toString()
    .trim()
}
