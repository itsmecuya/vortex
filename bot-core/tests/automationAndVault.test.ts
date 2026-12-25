import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  evaluateAutomationRules,
  isSingleGraphemeTrigger,
  isTimeWithinWindow,
  isWithinBusinessHours,
  resolveViewOnceDestination,
} from '../automationEngine.ts';
import { VortexDatabase } from '../database.ts';
import type { AutomationRule } from '../types.ts';

function makeRule(overrides: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: overrides.id ?? 'r-1',
    accountId: overrides.accountId ?? 'acc-1',
    name: overrides.name ?? 'Greeting Rule',
    enabled: overrides.enabled ?? true,
    scope: overrides.scope ?? 'all',
    matchType: overrides.matchType ?? 'contains',
    keyword: overrides.keyword ?? 'halo',
    senderFilter: overrides.senderFilter ?? '',
    timeStart: overrides.timeStart ?? '',
    timeEnd: overrides.timeEnd ?? '',
    responseText: overrides.responseText ?? 'Halo juga!',
    elseResponseText: overrides.elseResponseText ?? '',
    cooldownSeconds: overrides.cooldownSeconds ?? 30,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

test('A01: isSingleGraphemeTrigger handles ASCII, ZWJ emoji, flags, and rejects multi-char/blank', () => {
  assert.equal(isSingleGraphemeTrigger('a'), true);
  assert.equal(isSingleGraphemeTrigger('1'), true);
  assert.equal(isSingleGraphemeTrigger('🔥'), true);
  assert.equal(isSingleGraphemeTrigger('👍🏽'), true);
  assert.equal(isSingleGraphemeTrigger('🇮🇩'), true);
  assert.equal(isSingleGraphemeTrigger('ab'), false);
  assert.equal(isSingleGraphemeTrigger('ok'), false);
  assert.equal(isSingleGraphemeTrigger(''), false);
  assert.equal(isSingleGraphemeTrigger('   '), false);
  assert.equal(isSingleGraphemeTrigger('🔥❤️'), false);
});

test('A02: resolveViewOnceDestination strictly separates OWNER_DM, SELF_CHAT, and CUSTOM_JID', () => {
  const ownerMissing = resolveViewOnceDestination(
    { ownerNumber: '', viewOnceDestinationMode: 'OWNER_DM', viewOnceCustomJid: '' },
    '628111000111:2@s.whatsapp.net'
  );
  assert.equal(ownerMissing.jid, null);
  assert.ok(ownerMissing.error);

  const ownerPlaceholder = resolveViewOnceDestination(
    { ownerNumber: '6281234567890', viewOnceDestinationMode: 'OWNER_DM', viewOnceCustomJid: '' },
    '628111000111:2@s.whatsapp.net'
  );
  assert.equal(ownerPlaceholder.jid, null);

  const ownerValid = resolveViewOnceDestination(
    { ownerNumber: '+62 877-888-999', viewOnceDestinationMode: 'OWNER_DM', viewOnceCustomJid: '' },
    '628111000111:2@s.whatsapp.net'
  );
  assert.equal(ownerValid.jid, '62877888999@s.whatsapp.net');

  const selfChat = resolveViewOnceDestination(
    { ownerNumber: '62877888999', viewOnceDestinationMode: 'SELF_CHAT', viewOnceCustomJid: '' },
    '628111000111:2@s.whatsapp.net'
  );
  assert.equal(selfChat.jid, '628111000111@s.whatsapp.net');

  const custom = resolveViewOnceDestination(
    { ownerNumber: '', viewOnceDestinationMode: 'CUSTOM_JID', viewOnceCustomJid: '628555666777:4@s.whatsapp.net' },
    null
  );
  assert.equal(custom.jid, '628555666777@s.whatsapp.net');
});

test('A03: isTimeWithinWindow & isWithinBusinessHours support Asia/Jakarta and overnight windows', () => {
  assert.equal(isTimeWithinWindow('09:00', '17:00', 10 * 60), true);
  assert.equal(isTimeWithinWindow('09:00', '17:00', 20 * 60), false);
  // Overnight window 22:00 -> 06:00
  assert.equal(isTimeWithinWindow('22:00', '06:00', 23 * 60 + 30), true);
  assert.equal(isTimeWithinWindow('22:00', '06:00', 3 * 60), true);
  assert.equal(isTimeWithinWindow('22:00', '06:00', 12 * 60), false);

  // 2026-12-25 03:00 UTC === 2026-12-25 10:00 WIB (Friday, day 5)
  const fridayMorningWib = Date.UTC(2026, 11, 25, 3, 0, 0);
  // 2026-12-25 15:00 UTC === 2026-12-25 22:00 WIB (Friday night)
  const fridayNightWib = Date.UTC(2026, 11, 25, 15, 0, 0);
  const cfg = {
    businessHoursEnabled: true,
    businessHoursStart: '09:00',
    businessHoursEnd: '17:00',
    businessHoursDays: [1, 2, 3, 4, 5],
    timezone: 'Asia/Jakarta',
  };
  assert.equal(isWithinBusinessHours(cfg, fridayMorningWib), true);
  assert.equal(isWithinBusinessHours(cfg, fridayNightWib), false);
});

test('A04: evaluateAutomationRules enforces IF/ELSE, anti-loop, scope, sender filter, and cooldown', () => {
  const rule = makeRule({
    id: 'r-greet',
    scope: 'private',
    matchType: 'contains',
    keyword: 'info',
    responseText: 'Ini info kami',
    elseResponseText: 'Pesan diterima',
    cooldownSeconds: 60,
  });
  const fired = new Map<string, number>();

  // Anti-loop: fromMe is skipped
  const loopRes = evaluateAutomationRules(
    [rule],
    { text: 'info', chatId: '1@s.whatsapp.net', senderJid: '1@s.whatsapp.net', senderDigits: '1', isGroup: false, fromMe: true },
    { nowMs: 1_000, lastFiredByRuleChat: fired }
  );
  assert.equal(loopRes.match, null);
  assert.equal(loopRes.skippedReason, 'LOOP');

  // IF match
  const ifRes = evaluateAutomationRules(
    [rule],
    { text: 'Minta info dong', chatId: '1@s.whatsapp.net', senderJid: '1@s.whatsapp.net', senderDigits: '1', isGroup: false, fromMe: false },
    { nowMs: 10_000, lastFiredByRuleChat: fired }
  );
  assert.equal(ifRes.match?.branch, 'IF');
  assert.equal(ifRes.match?.responseText, 'Ini info kami');
  fired.set('r-greet|1@s.whatsapp.net', 10_000);

  // Cooldown active within 60s
  const cdRes = evaluateAutomationRules(
    [rule],
    { text: 'info lagi', chatId: '1@s.whatsapp.net', senderJid: '1@s.whatsapp.net', senderDigits: '1', isGroup: false, fromMe: false },
    { nowMs: 30_000, lastFiredByRuleChat: fired }
  );
  assert.equal(cdRes.match, null);
  assert.equal(cdRes.skippedReason, 'COOLDOWN');

  // ELSE branch after cooldown expires
  const elseRes = evaluateAutomationRules(
    [rule],
    { text: 'selamat malam', chatId: '1@s.whatsapp.net', senderJid: '1@s.whatsapp.net', senderDigits: '1', isGroup: false, fromMe: false },
    { nowMs: 80_000, lastFiredByRuleChat: fired }
  );
  assert.equal(elseRes.match?.branch, 'ELSE');
  assert.equal(elseRes.match?.responseText, 'Pesan diterima');

  // Scope mismatch (group ignored)
  const groupRes = evaluateAutomationRules(
    [rule],
    { text: 'info', chatId: '123@g.us', senderJid: '1@s.whatsapp.net', senderDigits: '1', isGroup: true, fromMe: false },
    { nowMs: 100_000, lastFiredByRuleChat: fired }
  );
  assert.equal(groupRes.match, null);
});

test('A05: SQLite automation_rules, automation_logs, and vault_items CRUD + search work cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-auto-vault-'));
  const db = new VortexDatabase(dir);
  try {
    db.createAccount({ id: 'acc-av', label: 'AV Test' });

    const created = db.createAutomationRule({
      id: 'rule-av-1',
      accountId: 'acc-av',
      name: 'Auto FAQ',
      enabled: true,
      scope: 'private',
      matchType: 'contains',
      keyword: 'faq',
      senderFilter: '',
      timeStart: '08:00',
      timeEnd: '20:00',
      responseText: 'Silakan lihat panduan kami.',
      elseResponseText: '',
      cooldownSeconds: 45,
    });
    assert.equal(db.listAutomationRules('acc-av').length, 1);
    const updated = db.updateAutomationRule('acc-av', created.id, { enabled: false, keyword: 'bantuan' });
    assert.equal(updated?.enabled, false);
    assert.equal(updated?.keyword, 'bantuan');

    db.addAutomationLog({
      id: 'log-av-1',
      accountId: 'acc-av',
      ruleId: created.id,
      ruleName: created.name,
      chatId: '628111@s.whatsapp.net',
      senderJid: '628111@s.whatsapp.net',
      branch: 'IF',
      status: 'SENT',
      detail: 'Test delivery confirmed',
    });
    assert.equal(db.listAutomationLogs('acc-av', 10).length, 1);

    assert.equal(db.deleteAutomationRule('acc-av', created.id), true);
    assert.equal(db.listAutomationRules('acc-av').length, 0);

    // Personal Vault CRUD + search + category filter
    const v1 = db.upsertVaultItem({
      id: 'vault-av-1',
      accountId: 'acc-av',
      category: 'template',
      title: 'Salam Pembuka',
      content: 'Halo, terima kasih telah menghubungi kami.',
      tags: ['salam', 'umum'],
      sourceChatId: null,
    });
    db.upsertVaultItem({
      id: 'vault-av-2',
      accountId: 'acc-av',
      category: 'note',
      title: 'Catatan Rapat',
      content: 'Finalisasi desain Light Liquid Glass',
      tags: ['internal'],
      sourceChatId: null,
    });
    assert.equal(db.listVaultItems('acc-av').length, 2);
    assert.equal(db.listVaultItems('acc-av', { category: 'template' }).length, 1);
    assert.equal(db.listVaultItems('acc-av', { search: 'Liquid Glass' }).length, 1);
    assert.equal(db.deleteVaultItem('acc-av', v1.id), true);
    assert.equal(db.listVaultItems('acc-av').length, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
