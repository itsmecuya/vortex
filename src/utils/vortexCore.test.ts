import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMediaCommand,
  countTotalCommands,
  decodeVortexSessionId,
  encodeVortexSessionId,
  filterVortexPlugins,
  formatUptime,
  generatePairingCode,
  isValidWhatsAppPhone,
  normalizePhoneNumber,
} from './vortexCore';
import { VORTEX_PLUGINS } from '../core/vortexCatalog';

test('normalizePhoneNumber strips non-digits and validates WhatsApp phone lengths', () => {
  assert.equal(normalizePhoneNumber('+62 812-3456-7890'), '6281234567890');
  assert.equal(isValidWhatsAppPhone('+62 812-3456-7890'), true);
  assert.equal(isValidWhatsAppPhone('12345'), false);
  assert.equal(isValidWhatsAppPhone('12345678901234567'), false);
});

test('generatePairingCode produces deterministic XXXX-XXXX format when seeded', () => {
  const code = generatePairingCode(42);
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(code, generatePairingCode(42));
});

test('VORTEX:~ session encoder/decoder round-trips cleanly and rejects invalid tokens', () => {
  const token = encodeVortexSessionId({
    version: '3.0.3',
    engine: '@whiskeysockets/baileys@7.0.2',
    nodeVersion: '22.14.0',
    phone: '6281234567890',
    botName: 'Vortex',
    exportedAt: '2026-12-25T00:00:00.000Z',
    deviceId: 'android16-arm64-v8a',
  });
  assert.ok(token.startsWith('VORTEX:~'));

  const decoded = decodeVortexSessionId(token);
  assert.ok(decoded);
  assert.equal(decoded.phone, '6281234567890');
  assert.equal(decoded.engine, '@whiskeysockets/baileys@7.0.2');
  assert.equal(decodeVortexSessionId('INVALID:~abc'), null);
  assert.equal(decodeVortexSessionId('VORTEX:~not-base64!!!'), null);
});

test('buildMediaCommand supports ffmpeg, ffprobe, and imagemagick presets with safe sanitization', () => {
  const fit = buildMediaCommand({
    preset: 'sticker-fit',
    inputFile: 'video;rm -rf /.mp4',
    fps: 15,
    maxDurationSec: 10,
    quality: 80,
    audioBitrateKbps: 128,
    packName: 'Vortex',
    authorName: 'Android',
    cropSquare: false,
  });
  assert.equal(fit.tool, 'ffmpeg');
  assert.ok(!fit.command.includes(';'));
  assert.ok(fit.command.includes('scale=512:512'));

  const crop = buildMediaCommand({
    preset: 'sticker-crop',
    inputFile: 'photo.jpg',
    fps: 15,
    maxDurationSec: 10,
    quality: 85,
    audioBitrateKbps: 128,
    packName: 'Vortex',
    authorName: 'Android',
    cropSquare: true,
  });
  assert.equal(crop.tool, 'imagemagick');
  assert.ok(crop.command.startsWith('magick '));

  const soundSticker = buildMediaCommand({
    preset: 'sticker-sound',
    inputFile: 'clip.mp4',
    fps: 12,
    maxDurationSec: 99,
    quality: 75,
    audioBitrateKbps: 96,
    packName: 'Vortex',
    authorName: 'Android',
    cropSquare: false,
  });
  assert.ok(soundSticker.command.includes('-t 12 '));
  assert.ok(soundSticker.command.includes('libopus'));

  const probe = buildMediaCommand({
    preset: 'probe-info',
    inputFile: 'sample.mp4',
    fps: 15,
    maxDurationSec: 10,
    quality: 80,
    audioBitrateKbps: 128,
    packName: 'Vortex',
    authorName: 'Android',
    cropSquare: false,
  });
  assert.equal(probe.tool, 'ffprobe');
  assert.ok(probe.command.includes('-print_format json'));
});

test('filterVortexPlugins filters by category and command search accurately', () => {
  const aiOnly = filterVortexPlugins(VORTEX_PLUGINS, 'AI', '');
  assert.ok(aiOnly.length >= 2);
  assert.ok(aiOnly.every((p) => p.category === 'AI'));

  const playSearch = filterVortexPlugins(VORTEX_PLUGINS, 'All', 'lyrics');
  assert.equal(playSearch.length, 1);
  assert.equal(playSearch[0].id, 'music');

  assert.equal(VORTEX_PLUGINS.length, 20);
  assert.ok(countTotalCommands(VORTEX_PLUGINS) >= 45);
});

test('formatUptime formats HH:MM:SS cleanly', () => {
  assert.equal(formatUptime(0), '00:00:00');
  assert.equal(formatUptime(3661), '01:01:01');
  assert.equal(formatUptime(-5), '00:00:00');
});
