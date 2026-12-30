/** Replaces secrets in free text. Topic words stay as they are. */
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const TOKENS = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._\-+/=]{16,}/gi,
];
const KEY_VALUE =
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\s*[=:]\s*['"]?[^\s'"]+/gi;
const OTP = /\b(?:otp|one[-\s]?time(?:\s+code)?|verification code|auth(?:entication)? code)\s*[=:]?\s*\d{4,8}\b/gi;
const CARD = /\b(?:\d[ -]*?){13,19}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return digits.length >= 13 && digits.length <= 19 && sum % 10 === 0;
}

export function stripSecrets(text: string): string {
  let out = text.replace(PRIVATE_KEY, '[removed]').replace(KEY_VALUE, '[removed]').replace(OTP, '[removed]');
  for (const pattern of TOKENS) out = out.replace(pattern, '[removed]');
  return out.replace(CARD, (match) => (luhn(match.replace(/\D/g, '')) ? '[removed]' : match));
}
