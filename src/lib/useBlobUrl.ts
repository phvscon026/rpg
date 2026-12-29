import { useEffect, useState } from 'react';
import { getBlobUrl } from '../db/database';

export function useBlobUrl(blobId?: string): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!blobId) {
      setUrl(null);
      return;
    }

    getBlobUrl(blobId).then((resolved) => {
      if (!active) {
        if (resolved) URL.revokeObjectURL(resolved);
        return;
      }
      objectUrl = resolved;
      setUrl(resolved);
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [blobId]);

  return url;
}
