import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";

const ALLOWED_GOOGLE_HOSTS = new Set([
  "docs.google.com",
  "drive.google.com",
  "script.google.com",
  "script.googleusercontent.com",
  "sheets.googleapis.com",
]);

let ephemeralKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const configured =
    process.env.DATA_SOURCE_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return createHash("sha256").update(configured).digest();
  }
  if (!ephemeralKey) {
    ephemeralKey = randomBytes(32);
  }
  return ephemeralKey;
}

export function encryptSecret(plainText: string | null | undefined): string | null {
  const trimmed = plainText?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("enc:v1:")) return trimmed;

  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSecret(cipherText: string | null | undefined): string | null {
  if (!cipherText) return null;
  if (!cipherText.startsWith("enc:v1:")) {
    return cipherText;
  }

  const parts = cipherText.split(":");
  if (parts.length !== 5) return null;
  const [, , ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;

  try {
    const key = getEncryptionKey();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function maskSecret(value: string | null | undefined): string | null {
  if (!value) return null;
  const plain = decryptSecret(value) ?? "";
  if (!plain) return "••••••••";
  if (plain.length <= 4) return "••••••••";
  return `••••••••${plain.slice(-4)}`;
}

export function sanitizeAuditPayload(
  payload: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!payload) return null;
  const sensitiveKeys = /token|secret|password|privatekey|private_key|encrypted/i;
  const output: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(payload)) {
    if (sensitiveKeys.test(key)) {
      output[key] = value ? "••••••••" : null;
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      output[key] = sanitizeAuditPayload(value as Record<string, unknown>);
    } else {
      output[key] = value;
    }
  }
  return output;
}

export function hashPasswordScrypt(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(candidate: string, storedSecret: string): boolean {
  if (!candidate || !storedSecret) return false;

  if (storedSecret.startsWith("scrypt:")) {
    const parts = storedSecret.split(":");
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    if (!salt || !hashHex) return false;
    try {
      const expected = Buffer.from(hashHex, "hex");
      const actual = scryptSync(candidate, salt, 64);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  const a = Buffer.from(candidate);
  const b = Buffer.from(storedSecret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type GoogleUrlValidationResult =
  | {
      valid: true;
      normalizedUrl: string;
      hostname: string;
      spreadsheetId: string | null;
      sheetGid: string | null;
    }
  | {
      valid: false;
      error: string;
    };

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "[::1]"
  ) {
    return true;
  }

  const unbracketed = lower.replace(/^\[|\]$/g, "");
  if (isIP(unbracketed) !== 0) {
    return true;
  }
  return false;
}

export function validateGoogleDataSourceUrl(rawUrl: string): GoogleUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "URL sumber data wajib diisi." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Format URL tidak valid. Gunakan tautan https://..." };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      error: "Hanya URL HTTPS yang diizinkan demi keamanan koneksi.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: "URL tidak boleh menyertakan kredensial username/password.",
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrLocalHostname(hostname)) {
    return {
      valid: false,
      error: "Alamat localhost, IP privat, atau jaringan internal ditolak.",
    };
  }

  if (!ALLOWED_GOOGLE_HOSTS.has(hostname)) {
    return {
      valid: false,
      error:
        "Domain URL harus berasal dari layanan Google yang diizinkan (docs.google.com, drive.google.com, script.google.com, atau sheets.googleapis.com).",
    };
  }

  let spreadsheetId: string | null = null;
  let sheetGid: string | null = null;

  const sheetMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch?.[1]) {
    spreadsheetId = sheetMatch[1];
  } else {
    const driveMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (driveMatch?.[1]) {
      spreadsheetId = driveMatch[1];
    } else if (parsed.searchParams.get("id")) {
      spreadsheetId = parsed.searchParams.get("id");
    }
  }

  const queryGid = parsed.searchParams.get("gid");
  const hashGidMatch = parsed.hash.match(/gid=(\d+)/);
  if (queryGid && /^\d+$/.test(queryGid)) {
    sheetGid = queryGid;
  } else if (hashGidMatch?.[1]) {
    sheetGid = hashGidMatch[1];
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname,
    spreadsheetId,
    sheetGid,
  };
}

const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(
  key: string,
  maxRequests = 15,
  windowMs = 60_000,
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, timestamps);
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetRateLimitsForTest() {
  rateBuckets.clear();
}
