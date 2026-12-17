/**
 * Does the content start the way its declared type must (BL-348)? The client's
 * Content-Type is only a claim; an executable renamed .pdf would otherwise be
 * stored and later served as a PDF. Each allowed type needs a signature here:
 * a type with none is refused, so widening the allow-list is a code change.
 */
const startsWith = (content: Uint8Array, bytes: readonly number[]): boolean =>
  content.byteLength >= bytes.length && bytes.every((b, i) => content[i] === b);

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const ZIP_LOCAL_HEADER = [0x50, 0x4b, 0x03, 0x04];
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const SIGNATURES: Record<string, (content: Uint8Array) => boolean> = {
  'application/pdf': (c) => startsWith(c, ascii('%PDF-')),
  'image/png':       (c) => startsWith(c, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg':      (c) => startsWith(c, [0xff, 0xd8, 0xff]),
  'application/msword': (c) => startsWith(c, OLE2),
  // A .docx is a ZIP whose entries live under word/; a bare ZIP is not a Word document.
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': (c) =>
    startsWith(c, ZIP_LOCAL_HEADER) && Buffer.from(c.buffer, c.byteOffset, c.byteLength).includes('word/'),
};

export function contentMatchesMimeType(content: Uint8Array, mimeType: string): boolean {
  const matches = SIGNATURES[mimeType];
  return matches !== undefined && matches(content);
}
