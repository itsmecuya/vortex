import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { APP_IDENTITY, type Language } from '../core/designTokens';
import { GlassCard } from './LiquidGlass';
import { WaAgentLogo } from './WaAgentLogo';

interface AboutViewProps {
  language: Language;
}

export const AboutView: React.FC<AboutViewProps> = ({ language }) => {
  const isId = language === 'id';

  return (
    <div className="space-y-6 max-w-4xl">
      <GlassCard className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
        <WaAgentLogo size={72} className="shrink-0" />
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-[var(--md-on-surface)]">{APP_IDENTITY.appName}</h2>
          <p className="text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Platform otomasi WhatsApp multi-akun lokal-pertama dengan perlindungan privasi, View Once automation, Automation Studio, AFK & Jam Kerja, serta Personal Vault.'
              : 'Local-first multi-account WhatsApp automation platform with privacy-first read receipts, View Once automation, Automation Studio, AFK & Business Hours, and Personal Vault.'}
          </p>
          <p className="text-xs font-mono text-[var(--md-on-surface-muted)] tabular-nums pt-1">
            Package ID: {APP_IDENTITY.packageId} · Version {APP_IDENTITY.versionName} (code {APP_IDENTITY.versionCode})
          </p>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <GlassCard compact className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Identitas Produk Resmi' : 'Official Product Identity'}
          </h3>
          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Nama Aplikasi' : 'Application Name'}</dt>
              <dd className="font-medium text-[var(--md-on-surface)]">{APP_IDENTITY.appName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--md-on-surface-muted)]">Package ID</dt>
              <dd className="font-mono text-[var(--md-on-surface)]">{APP_IDENTITY.packageId}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--md-on-surface-muted)]">Version Name</dt>
              <dd className="font-mono tabular-nums text-[var(--md-on-surface)]">{APP_IDENTITY.versionName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--md-on-surface-muted)]">Version Code</dt>
              <dd className="font-mono tabular-nums text-[var(--md-on-surface)]">{APP_IDENTITY.versionCode}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Pengembang' : 'Developer'}</dt>
              <dd className="font-semibold text-[var(--md-on-surface)]">{APP_IDENTITY.developer}</dd>
            </div>
          </dl>
        </GlassCard>

        <GlassCard compact className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)] flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-[var(--lg-success)]" />
            {isId ? 'Privasi & Penyimpanan' : 'Privacy & Storage'}
          </h3>
          <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
            {isId
              ? 'Read receipt Studio Inbox default ke kebijakan "never". Kredensial sesi WhatsApp disimpan terisolasi di penyimpanan lokal dan tidak pernah dicetak di log atau dikirim ke layanan luar.'
              : 'Studio Inbox read receipts default to "never". WhatsApp session credentials stay isolated in local storage and are never printed in logs.'}
          </p>
        </GlassCard>
      </div>

      <GlassCard compact className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Atribusi & Lisensi' : 'Attributions & Licenses'}
        </h3>
        <ul className="space-y-1.5 text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
          <li>
            <strong className="text-[var(--md-on-surface)]">CUYARA Core</strong> —{' '}
            {isId
              ? 'Referensi sistem desain Light Liquid Glass × Material You dan arsitektur produktivitas (CUYARA Core Proprietary License — CCPL v1.0, pemilik: SURYA ALFARIZKY / @ITSME.CUYA).'
              : 'Light Liquid Glass × Material You design system and productivity reference (CCPL v1.0, owner: SURYA ALFARIZKY / @ITSME.CUYA).'}
          </li>
          <li>
            <strong className="text-[var(--md-on-surface)]">@whiskeysockets/baileys</strong> (MIT) —{' '}
            {isId ? 'Protokol soket multi-device WhatsApp Web.' : 'WhatsApp Web multi-device socket protocol.'}
          </li>
          <li>
            <strong className="text-[var(--md-on-surface)]">docs/FEATURE_ADAPTATION_MATRIX.md</strong> —{' '}
            {isId
              ? 'Dokumentasi lengkap adaptasi fitur dan modul yang dikecualikan (tanpa POS/Inventory/HPP/Akuntansi).'
              : 'Complete feature adaptation and exclusion matrix (excluding POS/Inventory/COGS/Accounting).'}
          </li>
        </ul>
      </GlassCard>
    </div>
  );
};
