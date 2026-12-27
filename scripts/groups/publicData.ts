// Research descriptions and links are copied through several intermediate files.
// Drop a whole field if it may contain contact or meeting details, including URL parameters.
const privateText =
  /\+1\d{10}\b|\btel:\+?\d|[\w.%+-]+(?:@|%40)[\w.-]+\.[a-z]{2,}|(?:\(\d{3}\)[ -]?|\b\d{3}[-. ])\d{3}[-. ]\d{4}\b|\b(?:zoom\.us\/(?:j|my|s|w)\/|passcode|meeting id|password|pwd=|meet\.google\.com\/)/i;

export function publicGroupValue(_key: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (privateText.test(value)) return '';
  // Also inspect encoded URLs. A stray % in adjacent prose needn't stop decoding.
  const decoded = value.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  return privateText.test(decoded) ? '' : value;
}
