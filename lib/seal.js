// Cifratura autenticata (AES-256-GCM) per cookie e token salvati: chi non ha il segreto non può leggerli né modificarli.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const keyFor = (secret, purpose) => Buffer.from(hkdfSync('sha256', secret, 'fytto', purpose, 32));

/** `purpose` separa gli usi: un cookie di sessione non può essere spacciato per altro. */
export function seal(secret, purpose, value, ttlSeconds) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret, purpose), iv);
  const text = JSON.stringify({ value, exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

/** Restituisce il valore, oppure null se è assente, alterato, scaduto o cifrato con un altro segreto. */
export function unseal(secret, purpose, sealed) {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', keyFor(secret, purpose), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    const { value, exp } = JSON.parse(decipher.update(raw.subarray(28), undefined, 'utf8') + decipher.final('utf8'));
    return exp && exp < Date.now() ? null : value;
  } catch { return null; }
}
