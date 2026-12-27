// Research descriptions and links are copied through several intermediate files.
// Drop a whole field if it may contain contact or meeting details, including URL parameters.
const privateText =
  /\btel:\+?\d|[\w.%+-]+(?:@|%40)[\w.-]+\.[a-z]{2,}|(?:\(\d{3}\)[ -]?|\b\d{3}[-. ])\d{3}[-. ]\d{4}\b|\b(?:zoom\.us\/(?:j|my|s|w)\/|passcode|meeting id|password|pwd=|meet\.google\.com\/)/i;

export function publicGroupValue(_key: string, value: unknown): unknown {
  return typeof value === 'string' && privateText.test(value) ? '' : value;
}
