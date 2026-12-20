/**
 * Arabic text & digit normalization utilities shared across
 * Factory Unified Parties (360°) and Smart Bulk Excel Importer.
 */

const ARABIC_DIGITS_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

const normalizeDigits = (val) =>
  String(val ?? '').replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS_MAP[ch] || ch);

const stripDiacritics = (str) =>
  String(str ?? '').replace(/[\u064B-\u065F\u0670\u0640]/g, '');

const normalizeArabicText = (val) =>
  stripDiacritics(normalizeDigits(val))
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const normalizeArabicName = (val) =>
  normalizeArabicText(val)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const cleanDisplayName = (val) =>
  String(val ?? '').replace(/\u0640+/g, '').replace(/\s+/g, ' ').trim();

/**
 * Simple similarity score [0..1] between two normalized Arabic names
 * to surface potential alias matches ("اشرف" vs "أشرف الفحام").
 */
const nameSimilarity = (a, b) => {
  const na = normalizeArabicName(a);
  const nb = normalizeArabicName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const shorter = Math.min(na.length, nb.length);
    const longer = Math.max(na.length, nb.length);
    return shorter >= 3 ? Number((0.75 + 0.2 * (shorter / longer)).toFixed(2)) : 0.4;
  }
  const tokensA = new Set(na.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  if (shared === 0) return 0;
  return Number(((2 * shared) / (tokensA.size + tokensB.size)).toFixed(2));
};

module.exports = {
  normalizeDigits,
  normalizeArabicText,
  normalizeArabicName,
  cleanDisplayName,
  nameSimilarity,
};
