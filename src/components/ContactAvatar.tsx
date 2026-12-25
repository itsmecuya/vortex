import React, { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { vortexApi, type AvatarStatusDto } from '../core/apiClient';

const avatarMemoryCache = new Map<string, { url: string | null; status: AvatarStatusDto; at: number }>();
const MEMORY_TTL_MS = 10 * 60 * 1000;

function extractInitials(label: string): string {
  const cleaned = label
    .replace(/^\+?\d{6,16}\s*/, '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim();
  if (!cleaned) {
    const digits = label.replace(/\D/g, '');
    return digits.slice(-2) || 'WA';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export interface ContactAvatarProps {
  accountId: string | null;
  jid: string;
  label: string;
  isGroup?: boolean;
  initialUrl?: string | null;
  initialStatus?: AvatarStatusDto;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  fetchIfConnected?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ContactAvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-[11px]',
  md: 'h-10 w-10 text-xs',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-16 w-16 text-lg',
};

export function ContactAvatar({
  accountId,
  jid,
  label,
  isGroup = false,
  initialUrl = null,
  initialStatus = 'unknown',
  size = 'md',
  fetchIfConnected = false,
  className = '',
}: ContactAvatarProps) {
  const cacheKey = accountId ? `${accountId}|${jid}` : '';
  const [url, setUrl] = useState<string | null>(() => {
    if (initialUrl) return initialUrl;
    if (cacheKey) {
      const hit = avatarMemoryCache.get(cacheKey);
      if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.url;
    }
    return null;
  });
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    if (initialUrl) {
      setUrl(initialUrl);
      if (cacheKey) {
        avatarMemoryCache.set(cacheKey, { url: initialUrl, status: 'available', at: Date.now() });
      }
      return;
    }
    if (!accountId || !jid || !fetchIfConnected) return;
    if (initialStatus === 'unavailable' || initialStatus === 'restricted') return;

    const hit = avatarMemoryCache.get(cacheKey);
    if (hit && Date.now() - hit.at < MEMORY_TTL_MS) {
      setUrl(hit.url);
      return;
    }

    let cancelled = false;
    void vortexApi
      .getAvatar(accountId, jid)
      .then((res) => {
        if (cancelled) return;
        avatarMemoryCache.set(cacheKey, { url: res.url, status: res.status, at: Date.now() });
        setUrl(res.url);
      })
      .catch(() => {
        // Non-blocking fallback
      });

    return () => {
      cancelled = true;
    };
  }, [accountId, cacheKey, fetchIfConnected, initialStatus, initialUrl, jid]);

  const dim = SIZE_CLASSES[size];

  if (url && !imgError) {
    return (
      <img
        src={url}
        alt={label}
        loading="lazy"
        decoding="async"
        onError={() => setImgError(true)}
        className={`${dim} rounded-full object-cover shrink-0 bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)] ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dim} rounded-full shrink-0 flex items-center justify-center font-semibold bg-[var(--md-secondary-container)] text-[var(--md-primary)] border border-[var(--md-outline-variant)] select-none ${className}`}
    >
      {isGroup ? (
        <Users className={size === 'xs' ? 'h-3 w-3' : size === 'xl' ? 'h-7 w-7' : 'h-4 w-4'} />
      ) : (
        extractInitials(label)
      )}
    </div>
  );
}
