import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { demand } from "../domain.mjs";
export function encodeRecoveryCursor(key, payload) {
  demand(Buffer.isBuffer(key) && key.length===32, "cursor_key_unavailable", "backend cursor key required");
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}
export function decodeRecoveryCursor(key, token) {
  demand(Buffer.isBuffer(key) && key.length===32, "cursor_key_unavailable", "backend cursor key required");
  let payload;
  try {
    const bytes = Buffer.from(token, "base64url"), cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    payload = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
  } catch { demand(false, "invalid_cursor", "invalid recovery cursor"); }
  return payload;
}
