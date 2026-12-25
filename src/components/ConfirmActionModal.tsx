import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { GlassButton } from './LiquidGlass';

interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="lg-surface-elevated w-full max-w-md rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {destructive && (
              <div className="h-9 w-9 rounded-xl bg-rose-500/12 text-[var(--lg-error-text)] flex items-center justify-center shrink-0">
                <AlertTriangle className="h-4.5 w-4.5" />
              </div>
            )}
            <div>
              <h3 id="confirm-modal-title" className="text-base font-semibold text-[var(--md-on-surface)]">
                {title}
              </h3>
              <p className="mt-1 text-sm text-[var(--md-on-surface-variant)] leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
            aria-label={cancelLabel}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--md-outline-variant)]">
          <GlassButton variant="ghost" size="sm" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </GlassButton>
          <GlassButton
            variant={destructive ? 'danger' : 'primary'}
            size="sm"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Memproses…' : confirmLabel}
          </GlassButton>
        </div>
      </div>
    </div>
  );
};
