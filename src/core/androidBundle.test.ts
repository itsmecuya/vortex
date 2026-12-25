import test from 'node:test';
import assert from 'node:assert/strict';
import { ANDROID_BUNDLE_META, buildAndroidProjectFiles } from './androidBundle';

test('Android 16 arm64-v8a bundle contains required SDK, runtime, and binary specs', () => {
  const files = buildAndroidProjectFiles();
  assert.ok(files.length >= 12);
  assert.equal(ANDROID_BUNDLE_META.compileSdk, 36);
  assert.equal(ANDROID_BUNDLE_META.targetSdk, 36);
  assert.equal(ANDROID_BUNDLE_META.abi, 'arm64-v8a');
  assert.equal(ANDROID_BUNDLE_META.baileysVersion, '7.0.2');

  const gradle = files.find((f) => f.path === 'android/app/build.gradle.kts');
  assert.ok(gradle);
  assert.ok(gradle.content.includes('compileSdk = 36'));
  assert.ok(gradle.content.includes('targetSdk = 36'));
  assert.ok(gradle.content.includes('arm64-v8a'));
  assert.ok(gradle.content.includes('useLegacyPackaging = false'));

  const manifest = files.find((f) => f.path === 'android/app/src/main/AndroidManifest.xml');
  assert.ok(manifest);
  assert.ok(manifest.content.includes('FOREGROUND_SERVICE_DATA_SYNC'));
  assert.ok(manifest.content.includes('BotForegroundService'));
  assert.ok(manifest.content.includes('allowBackup="false"'));

  const pkgJson = files.find((f) => f.path === 'android/app/src/main/assets/bot-runtime/package.json');
  assert.ok(pkgJson);
  const parsed = JSON.parse(pkgJson.content) as {
    engines: { node: string };
    dependencies: Record<string, string>;
  };
  assert.equal(parsed.engines.node, '>=22.0.0');
  assert.equal(parsed.dependencies['@whiskeysockets/baileys'], '7.0.2');

  const engineKt = files.find((f) => f.path.endsWith('LocalNodeRuntimeEngine.kt'));
  assert.ok(engineKt);
  assert.ok(engineKt.content.includes('FFMPEG_PATH'));
  assert.ok(engineKt.content.includes('FFPROBE_PATH'));
  assert.ok(engineKt.content.includes('MAGICK_PATH'));

  for (const file of files) {
    assert.ok(file.content.trim().length > 20, `Expected non-empty content for ${file.path}`);
  }
});
