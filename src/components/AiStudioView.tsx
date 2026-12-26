import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Download,
  FileSearch,
  FileText,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  Table as TableIcon,
  Upload,
  Wand2,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  fetchApiBlob,
  vortexApi,
  type AiCapabilityMatrixRowDto,
  type AiGeneratedDocResultDto,
  type AiImageResultDto,
  type AiMediaItemDto,
  type AiOverviewDto,
} from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface AiStudioViewProps {
  language: Language;
  accountId: string | null;
  onLog?: (level: 'AI' | 'ERROR' | 'INFO', message: string) => void;
}

type StudioSection =
  | 'image_gen'
  | 'image_edit'
  | 'audio'
  | 'doc_gen'
  | 'doc_analysis'
  | 'embed_search'
  | 'matrix';

function statusShortClass(status: string): string {
  switch (status) {
    case 'IMPLEMENTED_AND_LIVE_TESTED':
      return 'text-[var(--lg-success-text)] font-semibold';
    case 'IMPLEMENTED_NOT_LIVE_TESTED':
    case 'MOCK_TESTED_ONLY':
      return 'text-[var(--md-primary)] font-medium';
    case 'PROVIDER_UNSUPPORTED':
    case 'NOT_IMPLEMENTED':
      return 'text-[var(--md-on-surface-muted)] opacity-75';
    default:
      return 'text-[var(--lg-warning-text)]';
  }
}

function statusShortLabel(status: string): string {
  switch (status) {
    case 'IMPLEMENTED_AND_LIVE_TESTED':
      return 'LIVE OK';
    case 'IMPLEMENTED_NOT_LIVE_TESTED':
      return 'READY*';
    case 'MOCK_TESTED_ONLY':
      return 'MOCK*';
    case 'PROVIDER_UNSUPPORTED':
      return '—';
    case 'NOT_IMPLEMENTED':
      return 'N/A';
    default:
      return 'UNK';
  }
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function AiStudioView({ language, accountId, onLog }: AiStudioViewProps) {
  const isId = language === 'id';
  const [section, setSection] = useState<StudioSection>('doc_gen');
  const [overview, setOverview] = useState<AiOverviewDto | null>(null);
  const [matrix, setMatrix] = useState<AiCapabilityMatrixRowDto[]>([]);
  const [consentGranted, setConsentGranted] = useState(false);

  // Image Generation state
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgAspect, setImgAspect] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [imgModel, setImgModel] = useState('');
  const [imgBusy, setImgBusy] = useState(false);
  const [imgResult, setImgResult] = useState<AiImageResultDto | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);

  // Image Editing state
  const [editFile, setEditFile] = useState<{ name: string; mime: 'image/png' | 'image/jpeg' | 'image/webp'; b64: string; url: string } | null>(null);
  const [editPrompt, setEditPrompt] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editResult, setEditResult] = useState<AiImageResultDto | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  // Audio Tools (TTS / STT) state
  const [ttsText, setTtsText] = useState('');
  const [ttsVoice, setTtsVoice] = useState('Kore');
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const [sttFile, setSttFile] = useState<{ name: string; mime: string; b64: string } | null>(null);
  const [sttBusy, setSttBusy] = useState(false);
  const [sttOutput, setSttOutput] = useState<string | null>(null);
  const [sttError, setSttError] = useState<string | null>(null);

  // Document Studio state
  const [docFormat, setDocFormat] = useState<'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'md' | 'txt'>('pdf');
  const [docTitle, setDocTitle] = useState('');
  const [docSubtitle, setDocSubtitle] = useState('');
  const [docBody, setDocBody] = useState('');
  const [docHeaders, setDocHeaders] = useState('Item,Quantity,Status');
  const [docRows, setDocRows] = useState('WA AGENT Core,1,Active\nDocument Studio,1,Ready');
  const [docBusy, setDocBusy] = useState(false);
  const [docResult, setDocResult] = useState<AiGeneratedDocResultDto | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  // Document Analysis state
  const [anaText, setAnaText] = useState('');
  const [anaPrompt, setAnaPrompt] = useState(isId ? 'Ringkas poin utama dokumen ini.' : 'Summarize the key points of this document.');
  const [anaBusy, setAnaBusy] = useState(false);
  const [anaOutput, setAnaOutput] = useState<string | null>(null);
  const [anaError, setAnaError] = useState<string | null>(null);

  // Embedding & Search state
  const [embedInput, setEmbedInput] = useState('');
  const [embedBusy, setEmbedBusy] = useState(false);
  const [embedOutput, setEmbedOutput] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState<string | null>(null);

  // Recent AI Studio History
  const [history, setHistory] = useState<AiMediaItemDto[]>([]);

  const loadContext = useCallback(async () => {
    if (!accountId) {
      setOverview(null);
      setMatrix([]);
      setHistory([]);
      return;
    }
    const [ov, mx, lib] = await Promise.all([
      vortexApi.getAiOverview(accountId).catch(() => null),
      vortexApi.getAiCapabilityMatrix(accountId).catch(() => null),
      vortexApi.listAiMedia(accountId, { limit: 8 }).catch(() => null),
    ]);
    if (ov) setOverview(ov);
    if (mx) setMatrix(mx.matrix);
    if (lib) setHistory(lib.items);
  }, [accountId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const downloadAiItem = async (item: AiMediaItemDto) => {
    if (!accountId) return;
    const blob = await fetchApiBlob(
      `/api/accounts/${encodeURIComponent(accountId)}/ai-media/${encodeURIComponent(item.id)}?download=1`
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!accountId) {
    return (
      <GlassCard className="p-8 text-center space-y-2">
        <Sparkles className="h-8 w-8 mx-auto text-[var(--md-primary)]" />
        <p className="text-sm font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Pilih atau buat akun terlebih dahulu untuk menggunakan AI Studio.' : 'Select or create an account first to open AI Studio.'}
        </p>
      </GlassCard>
    );
  }

  const handleGenerateImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgPrompt.trim() || imgBusy) return;
    setImgBusy(true);
    setImgError(null);
    setImgResult(null);
    try {
      const res = await vortexApi.generateAiImage(accountId, {
        prompt: imgPrompt.trim(),
        aspectRatio: imgAspect,
        ...(imgModel.trim() ? { modelId: imgModel.trim() } : {}),
        consentGranted,
        saveToLibrary: true,
      });
      setImgResult(res);
      onLog?.('AI', `Generated image via ${res.providerId ?? 'provider'} (${res.model ?? 'model'})`);
      void loadContext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image generation failed.';
      setImgError(msg);
      onLog?.('ERROR', msg);
    } finally {
      setImgBusy(false);
    }
  };

  const handleEditImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setEditError(isId ? 'Hanya PNG, JPEG, atau WebP yang didukung.' : 'Only PNG, JPEG, or WebP are supported.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setEditError(isId ? 'Ukuran file maksimum 8 MB.' : 'Maximum file size is 8 MB.');
      return;
    }
    const b64 = await fileToBase64(file);
    const url = URL.createObjectURL(file);
    setEditError(null);
    setEditFile({
      name: file.name,
      mime: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
      b64,
      url,
    });
  };

  const handleEditImageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editFile || !editPrompt.trim() || editBusy) return;
    setEditBusy(true);
    setEditError(null);
    setEditResult(null);
    try {
      const res = await vortexApi.editAiImage(accountId, {
        prompt: editPrompt.trim(),
        sourceImageBase64: editFile.b64,
        sourceMimeType: editFile.mime,
        consentGranted,
        saveToLibrary: true,
      });
      setEditResult(res);
      void loadContext();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Image editing failed.');
    } finally {
      setEditBusy(false);
    }
  };

  const handleTts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ttsText.trim() || ttsBusy) return;
    setTtsBusy(true);
    setTtsError(null);
    setTtsAudioUrl(null);
    try {
      const res = await vortexApi.runAiSpecialized(accountId, 'tts', {
        text: ttsText.trim(),
        voice: ttsVoice,
        consentGranted,
      });
      if (res.audioBase64 && typeof res.audioBase64 === 'string') {
        const mime = typeof res.mimeType === 'string' ? res.mimeType : 'audio/wav';
        setTtsAudioUrl(`data:${mime};base64,${res.audioBase64}`);
      } else {
        setTtsError(String(res.error ?? 'No audio returned.'));
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'TTS failed.');
    } finally {
      setTtsBusy(false);
    }
  };

  const handleSttFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setSttError(isId ? 'Audio maksimum 10 MB.' : 'Maximum audio size is 10 MB.');
      return;
    }
    const b64 = await fileToBase64(file);
    setSttError(null);
    setSttFile({ name: file.name, mime: file.type || 'audio/mpeg', b64 });
  };

  const handleSttRun = async () => {
    if (!sttFile || sttBusy) return;
    setSttBusy(true);
    setSttError(null);
    setSttOutput(null);
    try {
      const res = await vortexApi.runAiSpecialized(accountId, 'audio_transcription', {
        audioBase64: sttFile.b64,
        mimeType: sttFile.mime,
        consentGranted,
      });
      setSttOutput(typeof res.text === 'string' ? res.text : JSON.stringify(res, null, 2));
    } catch (err) {
      setSttError(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setSttBusy(false);
    }
  };

  const handleGenerateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || docBusy) return;
    setDocBusy(true);
    setDocError(null);
    setDocResult(null);
    try {
      const isTabular = docFormat === 'xlsx' || docFormat === 'csv';
      const payload: Parameters<typeof vortexApi.generateAiDocument>[1] = {
        format: docFormat,
        title: docTitle.trim(),
        subtitle: docSubtitle.trim() || undefined,
        author: '@ITSME.CUYA - SURYA ALFARIZKY',
        saveToLibrary: true,
      };
      if (isTabular) {
        const headers = docHeaders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const rows = docRows
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => line.split(',').map((c) => c.trim()));
        payload.table = { sheetName: 'WA AGENT', headers: headers.length > 0 ? headers : ['Column'], rows };
      } else {
        payload.body = docBody.trim() || docTitle.trim();
      }
      const res = await vortexApi.generateAiDocument(accountId, payload);
      setDocResult(res);
      onLog?.('INFO', `Created ${res.fileName} (${res.validationDetail})`);
      void loadContext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document generation failed.';
      setDocError(msg);
      onLog?.('ERROR', msg);
    } finally {
      setDocBusy(false);
    }
  };

  const handleAnalyzeDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!anaText.trim() || anaBusy) return;
    setAnaBusy(true);
    setAnaError(null);
    setAnaOutput(null);
    try {
      const res = await vortexApi.runAiSpecialized(accountId, 'document', {
        mimeType: 'text/plain',
        textContent: anaText,
        prompt: anaPrompt.trim() || 'Summarize this document.',
        consentGranted,
      });
      setAnaOutput(typeof res.text === 'string' ? res.text : String(res.error ?? 'No response.'));
    } catch (err) {
      setAnaError(err instanceof Error ? err.message : 'Document analysis failed.');
    } finally {
      setAnaBusy(false);
    }
  };

  const handleEmbed = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = embedInput
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length === 0 || embedBusy) return;
    setEmbedBusy(true);
    setEmbedError(null);
    setEmbedOutput(null);
    try {
      const res = await vortexApi.runAiSpecialized(accountId, 'embedding', {
        texts: lines.slice(0, 16),
        consentGranted,
      });
      setEmbedOutput(
        JSON.stringify(
          {
            providerId: res.providerId,
            model: res.model,
            dimensions: res.dimensions,
            vectors: Array.isArray(res.embeddings) ? res.embeddings.length : 0,
          },
          null,
          2
        )
      );
    } catch (err) {
      setEmbedError(err instanceof Error ? err.message : 'Embedding request failed.');
    } finally {
      setEmbedBusy(false);
    }
  };

  const navTabs: Array<{ id: StudioSection; label: string; icon: React.ReactNode }> = [
    { id: 'doc_gen', label: isId ? 'Document Studio' : 'Document Studio', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'image_gen', label: isId ? 'Gambar AI' : 'Image Gen', icon: <ImageIcon className="h-3.5 w-3.5" /> },
    { id: 'image_edit', label: isId ? 'Edit Gambar' : 'Image Edit', icon: <Wand2 className="h-3.5 w-3.5" /> },
    { id: 'audio', label: isId ? 'Audio (TTS/STT)' : 'Audio Tools', icon: <AudioLines className="h-3.5 w-3.5" /> },
    { id: 'doc_analysis', label: isId ? 'Analisis Dokumen' : 'Doc Analysis', icon: <FileSearch className="h-3.5 w-3.5" /> },
    { id: 'embed_search', label: isId ? 'Embedding' : 'Embeddings', icon: <Search className="h-3.5 w-3.5" /> },
    { id: 'matrix', label: isId ? 'Matriks 13 Provider' : 'Capability Matrix', icon: <TableIcon className="h-3.5 w-3.5" /> },
  ];

  const routingMode = overview?.settings.routingMode ?? 'FREE_ONLY';

  return (
    <div className="space-y-5">
      {/* Studio Sub-Navigation */}
      <GlassCard compact className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId
              ? `Routing: ${routingMode} · Output AI disimpan terpisah dari media WhatsApp · Tidak pernah auto-kirim.`
              : `Routing: ${routingMode} · AI outputs stored separately from WhatsApp media · Never auto-sends.`}
          </p>
          <label className="inline-flex items-center gap-2 text-xs text-[var(--md-on-surface-variant)] cursor-pointer">
            <input
              type="checkbox"
              checked={consentGranted}
              onChange={(e) => setConsentGranted(e.target.checked)}
              className="accent-[var(--md-primary)]"
            />
            {isId ? 'Saya setuju mengirim input ke provider AI eksternal' : 'Consent to send prompt/file to external AI'}
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {navTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === t.id
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </GlassCard>

      {/* Active Section */}
      {section === 'doc_gen' && (
        <GlassCard className="space-y-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Document Studio (Pure-JS, Validasi Otomatis)' : 'Document Studio (Pure-JS, Auto-Validated)'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Membuat file PDF, DOCX, XLSX, PPTX, CSV, Markdown, atau TXT valid langsung di server tanpa dependensi native.'
                : 'Generates validated PDF, DOCX, XLSX, PPTX, CSV, Markdown, and TXT files directly on the server with zero native binaries.'}
            </p>
          </div>

          <form onSubmit={handleGenerateDoc} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--md-on-surface-muted)] mb-1">Format</label>
                <select
                  value={docFormat}
                  onChange={(e) => setDocFormat(e.target.value as typeof docFormat)}
                  className="w-full h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
                >
                  <option value="pdf">PDF (.pdf)</option>
                  <option value="docx">Word (.docx)</option>
                  <option value="xlsx">Excel (.xlsx)</option>
                  <option value="pptx">PowerPoint (.pptx)</option>
                  <option value="csv">CSV (.csv)</option>
                  <option value="md">Markdown (.md)</option>
                  <option value="txt">Plain Text (.txt)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--md-on-surface-muted)] mb-1">
                  {isId ? 'Judul Dokumen' : 'Document Title'}
                </label>
                <input
                  type="text"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder={isId ? 'Laporan Mingguan WA AGENT' : 'WA AGENT Weekly Report'}
                  className="w-full h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
                />
              </div>
            </div>

            <input
              type="text"
              value={docSubtitle}
              onChange={(e) => setDocSubtitle(e.target.value)}
              placeholder={isId ? 'Subjudul opsional' : 'Optional subtitle'}
              className="w-full h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
            />

            {docFormat === 'xlsx' || docFormat === 'csv' ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={docHeaders}
                  onChange={(e) => setDocHeaders(e.target.value)}
                  placeholder="Col1,Col2,Col3"
                  className="w-full h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-mono text-[var(--md-on-surface)]"
                />
                <textarea
                  rows={5}
                  value={docRows}
                  onChange={(e) => setDocRows(e.target.value)}
                  placeholder="Val1,Val2,Val3"
                  className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-mono text-[var(--md-on-surface)]"
                />
              </div>
            ) : (
              <textarea
                rows={6}
                value={docBody}
                onChange={(e) => setDocBody(e.target.value)}
                placeholder={isId ? 'Tulis isi dokumen (pisahkan paragraf dengan baris kosong)…' : 'Write document content (separate paragraphs with blank lines)…'}
                className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
              />
            )}

            <GlassButton type="submit" variant="primary" disabled={docBusy || !docTitle.trim()}>
              {docBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {docBusy ? (isId ? 'Membangun…' : 'Building…') : isId ? `Buat & Simpan .${docFormat}` : `Generate & Save .${docFormat}`}
            </GlassButton>
          </form>

          {docError && (
            <p role="alert" className="text-xs text-[var(--lg-error-text)] rounded-xl bg-[#E11D48]/10 px-3 py-2 border border-[#E11D48]/30">
              {docError}
            </p>
          )}

          {docResult && (
            <div className="rounded-xl border border-[var(--lg-success)]/35 bg-[var(--lg-success)]/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs space-y-0.5">
                <p className="font-semibold text-[var(--lg-success-text)]">{docResult.fileName}</p>
                <p className="font-mono text-[var(--md-on-surface-muted)]">
                  {docResult.validationDetail} · {docResult.sizeBytes} B
                </p>
              </div>
              {docResult.mediaItem && (
                <GlassButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={() => void downloadAiItem(docResult.mediaItem!)}>
                  {isId ? 'Unduh' : 'Download'}
                </GlassButton>
              )}
            </div>
          )}
        </GlassCard>
      )}

      {section === 'image_gen' && (
        <GlassCard className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Image Generation AI' : 'AI Image Generation'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--lg-warning)] shrink-0" />
              {isId
                ? 'Model gambar Gemini bersifat berbayar dan otomatis diblokir saat mode FREE_ONLY aktif. Cloudflare Workers AI FLUX.1 Schnell tersedia di katalog gratis.'
                : 'Gemini image models are paid tier and automatically blocked in FREE_ONLY mode. Cloudflare Workers AI FLUX.1 Schnell is cataloged as free tier.'}
            </p>
          </div>
          <form onSubmit={handleGenerateImage} className="space-y-3">
            <textarea
              rows={3}
              required
              value={imgPrompt}
              onChange={(e) => setImgPrompt(e.target.value)}
              placeholder={isId ? 'Deskripsikan gambar yang ingin dibuat…' : 'Describe the image to generate…'}
              className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={imgAspect}
                onChange={(e) => setImgAspect(e.target.value as typeof imgAspect)}
                className="h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
              >
                <option value="1:1">1:1 (Square)</option>
                <option value="16:9">16:9 (Landscape)</option>
                <option value="9:16">9:16 (Portrait)</option>
                <option value="4:3">4:3</option>
                <option value="3:4">3:4</option>
              </select>
              <input
                type="text"
                value={imgModel}
                onChange={(e) => setImgModel(e.target.value)}
                placeholder={isId ? 'Model ID opsional (otomatis jika kosong)' : 'Optional model ID (auto if empty)'}
                className="h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-mono text-[var(--md-on-surface)]"
              />
            </div>
            <GlassButton type="submit" variant="primary" disabled={imgBusy || !imgPrompt.trim()}>
              {imgBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
              {imgBusy ? (isId ? 'Membuat…' : 'Generating…') : isId ? 'Buat Gambar' : 'Generate Image'}
            </GlassButton>
          </form>
          {imgError && (
            <p role="alert" className="text-xs text-[var(--lg-error-text)] rounded-xl bg-[#E11D48]/10 px-3 py-2 border border-[#E11D48]/30">
              {imgError}
            </p>
          )}
          {imgResult?.imageBase64 && (
            <div className="space-y-2">
              <img
                src={`data:${imgResult.mimeType || 'image/png'};base64,${imgResult.imageBase64}`}
                alt={imgPrompt}
                className="max-h-96 rounded-2xl border border-[var(--md-outline-variant)] object-contain"
              />
              {imgResult.mediaItem && (
                <GlassButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={() => void downloadAiItem(imgResult.mediaItem!)}>
                  {isId ? 'Unduh dari Galeri AI' : 'Download from AI Library'}
                </GlassButton>
              )}
            </div>
          )}
        </GlassCard>
      )}

      {section === 'image_edit' && (
        <GlassCard className="space-y-4">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Image Editing AI (File Asli Dipertahankan)' : 'AI Image Editing (Original Preserved)'}
          </h3>
          <form onSubmit={handleEditImageSubmit} className="space-y-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-medium text-[var(--md-on-surface)] cursor-pointer hover:bg-[var(--md-secondary-container)]">
              <Upload className="h-4 w-4" />
              {editFile ? editFile.name : isId ? 'Pilih gambar sumber (PNG/JPEG/WebP)' : 'Choose source image (PNG/JPEG/WebP)'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void handleEditImageFile(e)} />
            </label>
            <input
              type="text"
              required
              value={editPrompt}
              onChange={(e) => setEditPrompt(e.target.value)}
              placeholder={isId ? 'Instruksi edit (mis. buat latar belakang bersih)…' : 'Edit instruction (e.g. clean soft studio background)…'}
              className="w-full h-10 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
            />
            <GlassButton type="submit" variant="primary" disabled={editBusy || !editFile || !editPrompt.trim()}>
              {editBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
              {isId ? 'Jalankan Edit' : 'Run Edit'}
            </GlassButton>
          </form>
          {editError && (
            <p role="alert" className="text-xs text-[var(--lg-error-text)] rounded-xl bg-[#E11D48]/10 px-3 py-2 border border-[#E11D48]/30">
              {editError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {editFile && (
              <div className="space-y-1">
                <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Asli' : 'Original'}</p>
                <img src={editFile.url} alt="Original" className="max-h-64 rounded-xl border border-[var(--md-outline-variant)] object-contain" />
              </div>
            )}
            {editResult?.imageBase64 && (
              <div className="space-y-1">
                <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Hasil Edit' : 'Edited'}</p>
                <img
                  src={`data:${editResult.mimeType || 'image/png'};base64,${editResult.imageBase64}`}
                  alt="Edited"
                  className="max-h-64 rounded-xl border border-[var(--md-outline-variant)] object-contain"
                />
              </div>
            )}
          </div>
        </GlassCard>
      )}

      {section === 'audio' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <GlassCard className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Text-to-Speech (TTS)</h3>
            <form onSubmit={handleTts} className="space-y-3">
              <textarea
                rows={4}
                required
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder={isId ? 'Teks yang akan diubah menjadi suara…' : 'Text to synthesize into speech…'}
                className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
              />
              <div className="flex items-center gap-2">
                <select
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs text-[var(--md-on-surface)]"
                >
                  {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <GlassButton type="submit" variant="primary" disabled={ttsBusy || !ttsText.trim()}>
                  {ttsBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
                  {isId ? 'Buat Audio' : 'Generate Audio'}
                </GlassButton>
              </div>
            </form>
            {ttsError && <p className="text-xs text-[var(--lg-error-text)]">{ttsError}</p>}
            {ttsAudioUrl && <audio controls src={ttsAudioUrl} className="w-full mt-2" />}
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Speech-to-Text (STT)</h3>
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-medium text-[var(--md-on-surface)] cursor-pointer hover:bg-[var(--md-secondary-container)]">
              <Upload className="h-4 w-4" />
              {sttFile ? sttFile.name : isId ? 'Pilih file audio (max 10 MB)' : 'Choose audio file (max 10 MB)'}
              <input type="file" accept="audio/*" className="hidden" onChange={(e) => void handleSttFile(e)} />
            </label>
            <GlassButton variant="primary" disabled={sttBusy || !sttFile} onClick={() => void handleSttRun()}>
              {sttBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {isId ? 'Transkripsi Audio' : 'Transcribe Audio'}
            </GlassButton>
            {sttError && <p className="text-xs text-[var(--lg-error-text)]">{sttError}</p>}
            {sttOutput && (
              <pre className="text-xs font-mono whitespace-pre-wrap rounded-xl p-3 bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)] max-h-56 overflow-y-auto">
                {sttOutput}
              </pre>
            )}
          </GlassCard>
        </div>
      )}

      {section === 'doc_analysis' && (
        <GlassCard className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Analisis Dokumen AI' : 'AI Document Analysis'}
          </h3>
          <form onSubmit={handleAnalyzeDoc} className="space-y-3">
            <textarea
              rows={5}
              required
              value={anaText}
              onChange={(e) => setAnaText(e.target.value)}
              placeholder={isId ? 'Tempel teks dokumen untuk dianalisis…' : 'Paste document text to analyze…'}
              className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
            />
            <input
              type="text"
              value={anaPrompt}
              onChange={(e) => setAnaPrompt(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-sm text-[var(--md-on-surface)]"
            />
            <GlassButton type="submit" variant="primary" disabled={anaBusy || !anaText.trim()}>
              {anaBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSearch className="h-4 w-4" />}
              {isId ? 'Analisis Sekarang' : 'Analyze Document'}
            </GlassButton>
          </form>
          {anaError && <p className="text-xs text-[var(--lg-error-text)]">{anaError}</p>}
          {anaOutput && (
            <div className="rounded-xl p-3.5 bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs whitespace-pre-wrap text-[var(--md-on-surface)]">
              {anaOutput}
            </div>
          )}
        </GlassCard>
      )}

      {section === 'embed_search' && (
        <GlassCard className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Embedding Semantik' : 'Semantic Embeddings'}
          </h3>
          <form onSubmit={handleEmbed} className="space-y-3">
            <textarea
              rows={4}
              required
              value={embedInput}
              onChange={(e) => setEmbedInput(e.target.value)}
              placeholder={isId ? 'Satu teks per baris…' : 'One text entry per line…'}
              className="w-full p-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs font-mono text-[var(--md-on-surface)]"
            />
            <GlassButton type="submit" variant="primary" disabled={embedBusy || !embedInput.trim()}>
              {embedBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {isId ? 'Hitung Embedding' : 'Generate Embeddings'}
            </GlassButton>
          </form>
          {embedError && <p className="text-xs text-[var(--lg-error-text)]">{embedError}</p>}
          {embedOutput && (
            <pre className="text-xs font-mono rounded-xl p-3 bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]">
              {embedOutput}
            </pre>
          )}
        </GlassCard>
      )}

      {section === 'matrix' && (
        <GlassCard className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Matriks Kapabilitas 13 Provider AI' : '13-Provider AI Capability Matrix'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? '*READY / MOCK menandakan adapter siap & teruji mock, belum diverifikasi dengan API key eksternal live.'
                : '*READY / MOCK indicates adapter is implemented or mock-tested, not yet live-verified with external API keys.'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="border-b border-[var(--md-outline-variant)] text-left text-[var(--md-on-surface-muted)]">
                  <th className="py-2 pr-3 font-sans font-semibold">Provider</th>
                  <th className="py-2 px-2">Text</th>
                  <th className="py-2 px-2">ImgIn</th>
                  <th className="py-2 px-2">ImgGen</th>
                  <th className="py-2 px-2">ImgEd</th>
                  <th className="py-2 px-2">STT</th>
                  <th className="py-2 px-2">TTS</th>
                  <th className="py-2 px-2">DocAn</th>
                  <th className="py-2 px-2">DocGen</th>
                  <th className="py-2 px-2">Embed</th>
                  <th className="py-2 px-2">Rerank</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--md-outline-variant)]">
                {matrix.map((row) => (
                  <tr key={row.providerId} className="hover:bg-[var(--md-surface-container-low)]">
                    <td className="py-2 pr-3 font-sans font-semibold text-[var(--md-on-surface)] whitespace-nowrap">{row.providerId}</td>
                    {[
                      row.text,
                      row.imageInput,
                      row.imageGeneration,
                      row.imageEditing,
                      row.stt,
                      row.tts,
                      row.documentAnalysis,
                      row.documentGeneration,
                      row.embedding,
                      row.rerank,
                    ].map((cell, i) => (
                      <td key={i} className={`py-2 px-2 whitespace-nowrap ${statusShortClass(cell)}`}>
                        {statusShortLabel(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {/* Isolated AI Outputs Recent History */}
      {history.length > 0 && (
        <GlassCard compact className="space-y-2">
          <p className="text-xs font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Riwayat Output AI Terbaru (Terpisah dari WhatsApp)' : 'Recent AI Studio Outputs (Isolated from WhatsApp)'}
          </p>
          <div className="divide-y divide-[var(--md-outline-variant)]">
            {history.map((item) => (
              <div key={item.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-[var(--md-on-surface)] truncate">{item.fileName}</p>
                  <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                    {item.kind} · {Math.max(1, Math.round(item.sizeBytes / 1024))} KB · {item.model ?? item.source}
                  </p>
                </div>
                <GlassButton size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} onClick={() => void downloadAiItem(item)}>
                  {isId ? 'Unduh' : 'Download'}
                </GlassButton>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </div>
  );
}
