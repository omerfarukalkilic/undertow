'use client';

import { useState } from 'react';

/** Decorative token icon (the name is next to it): third-party image, no referrer; initials when missing or broken. */
export function TokenIcon({ url, symbol, size = 22 }: { url: string | null; symbol: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <span className="markets-icon markets-icon-fallback" style={size !== 22 ? { width: size, height: size, fontSize: size * 0.4 } : undefined} aria-hidden="true">
        {(symbol ?? '?').slice(0, 2)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small third-party icons; next/image would proxy them through our server
    <img src={url} alt="" width={size} height={size} style={size !== 22 ? { width: size, height: size } : undefined} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="markets-icon" onError={() => setFailed(true)} />
  );
}
