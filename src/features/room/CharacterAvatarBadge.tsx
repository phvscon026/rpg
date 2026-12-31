import { useEffect, useState } from 'react';
import { sanitizeSafeAvatarUrl } from '../../lib/socket';
import { useBlobUrl } from '../../lib/useBlobUrl';

interface CharacterAvatarBadgeProps {
  name: string;
  avatarUrl?: string | null;
  avatarBlobId?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-12 h-12 text-base',
};

/**
 * Exibe a imagem de avatar do personagem se válida e carregável; caso contrário
 * (ou em caso de `onError`), exibe um badge circular sólido com a inicial maiúscula do nome.
 */
export function CharacterAvatarBadge({
  name,
  avatarUrl,
  avatarBlobId,
  size = 'md',
}: CharacterAvatarBadgeProps) {
  const blobUrl = useBlobUrl(avatarBlobId ?? undefined);
  const safeRemoteUrl = sanitizeSafeAvatarUrl(avatarUrl);
  const resolvedSrc = blobUrl || safeRemoteUrl || null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  const trimmedName = (name || '').trim();
  const initial = trimmedName ? trimmedName.charAt(0).toUpperCase() : '?';

  if (resolvedSrc && !imgFailed) {
    return (
      <div
        className={`${SIZE_CLASSES[size]} rounded-full overflow-hidden border border-strong bg-inset shrink-0`}
      >
        <img
          src={resolvedSrc}
          alt={trimmedName || 'Personagem'}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      aria-label={trimmedName || 'Personagem'}
      className={`${SIZE_CLASSES[size]} rounded-full bg-accent text-accent-contrast font-extrabold flex items-center justify-center shrink-0 select-none`}
    >
      {initial}
    </div>
  );
}
