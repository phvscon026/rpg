/**
 * Gera um UUID v4 seguro em qualquer contexto (HTTPS, localhost ou HTTP em IP da rede local).
 * 1. Usa `globalThis.crypto.randomUUID()` quando disponível (Secure Context).
 * 2. Fallback via `globalThis.crypto.getRandomValues(new Uint8Array(16))` (funciona em HTTP LAN).
 * 3. Fallback final via `Math.random()`.
 */
export function generateUUID(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  // RFC 4122 versão 4
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return (
    hex.slice(0, 4).join('') +
    '-' +
    hex.slice(4, 6).join('') +
    '-' +
    hex.slice(6, 8).join('') +
    '-' +
    hex.slice(8, 10).join('') +
    '-' +
    hex.slice(10, 16).join('')
  );
}
