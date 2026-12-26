/**
 * Optional AI Provider Abstraction — strictly decoupled from core WA AGENT workflows.
 *
 * When GEMINI_API_KEY (or a per-account key) is not configured, all capabilities return
 * structured `{ available: false, ok: false }` responses so Dashboard, Studio Inbox,
 * automation, and plugins keep operating reliably without errors or fabricated results.
 */

export type AiCapability =
  | 'summarize_conversation'
  | 'smart_search'
  | 'classify_message'
  | 'draft_reply'
  | 'detect_spam'
  | 'assist_workflow';

export interface AiCapabilityResult<T> {
  ok: boolean;
  available: boolean;
  provider: string;
  capability: AiCapability;
  data: T | null;
  reason?: string;
}

export interface AiProviderStatus {
  available: boolean;
  provider: 'gemini' | 'none';
  reason: string;
  capabilities: Record<AiCapability, boolean>;
  requiresExplicitSendApproval: true;
}

export interface AiProvider {
  readonly id: 'gemini' | 'none';
  readonly available: boolean;
  summarizeConversation(messages: Array<{ fromMe: boolean; sender: string; text: string }>): Promise<AiCapabilityResult<{ summary: string; keyPoints: string[] }>>;
  smartSearch(query: string, candidates: Array<{ id: string; text: string }>): Promise<AiCapabilityResult<{ matchedIds: string[] }>>;
  classifyMessage(text: string): Promise<AiCapabilityResult<{ category: string; urgency: 'low' | 'normal' | 'high' }>>;
  draftReply(context: { lastMessage: string; tone?: 'formal' | 'friendly' | 'concise' }): Promise<AiCapabilityResult<{ draft: string }>>;
  detectSpam(text: string): Promise<AiCapabilityResult<{ isSpam: boolean; confidence: number; reason: string }>>;
  assistWorkflow(goal: string): Promise<AiCapabilityResult<{ suggestedRuleTitle: string; triggerHint: string; actionHint: string }>>;
}

export class UnavailableAiProvider implements AiProvider {
  readonly id = 'none' as const;
  readonly available = false;
  private readonly reason: string;

  constructor(reason = 'Penyedia AI (Gemini) belum dikonfigurasi pada environment ini.') {
    this.reason = reason;
  }

  private fail<T>(capability: AiCapability): AiCapabilityResult<T> {
    return { ok: false, available: false, provider: this.id, capability, data: null, reason: this.reason };
  }

  async summarizeConversation(): Promise<AiCapabilityResult<{ summary: string; keyPoints: string[] }>> {
    return this.fail('summarize_conversation');
  }
  async smartSearch(): Promise<AiCapabilityResult<{ matchedIds: string[] }>> {
    return this.fail('smart_search');
  }
  async classifyMessage(): Promise<AiCapabilityResult<{ category: string; urgency: 'low' | 'normal' | 'high' }>> {
    return this.fail('classify_message');
  }
  async draftReply(): Promise<AiCapabilityResult<{ draft: string }>> {
    return this.fail('draft_reply');
  }
  async detectSpam(): Promise<AiCapabilityResult<{ isSpam: boolean; confidence: number; reason: string }>> {
    return this.fail('detect_spam');
  }
  async assistWorkflow(): Promise<AiCapabilityResult<{ suggestedRuleTitle: string; triggerHint: string; actionHint: string }>> {
    return this.fail('assist_workflow');
  }
}

export function buildAiProviderStatus(geminiConfigured: boolean): AiProviderStatus {
  const ready = Boolean(geminiConfigured);
  return {
    available: ready,
    provider: ready ? 'gemini' : 'none',
    reason: ready
      ? 'Penyedia Gemini terkonfigurasi.'
      : 'GEMINI_API_KEY belum tersedia. Seluruh fitur inti non-AI (Inbox, Kontak, Media, Otomasi, Anti-Delete/Edit) tetap berjalan normal.',
    capabilities: {
      summarize_conversation: ready,
      smart_search: ready,
      classify_message: ready,
      draft_reply: ready,
      detect_spam: ready,
      assist_workflow: ready,
    },
    requiresExplicitSendApproval: true,
  };
}
