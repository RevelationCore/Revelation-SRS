import { describe, expect, it } from 'vitest';

import { contentMatchesMimeType, DEFAULT_ALLOWED_MIME_TYPES } from '../src/index.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const bytes = (...b: number[]) => Uint8Array.from(b);

describe('contentMatchesMimeType (BL-348)', () => {
  it('accepts content that starts with its type signature', () => {
    expect(contentMatchesMimeType(Buffer.from('%PDF-1.7\n...'), 'application/pdf')).toBe(true);
    expect(contentMatchesMimeType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), 'image/png')).toBe(true);
    expect(contentMatchesMimeType(bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg')).toBe(true);
    expect(contentMatchesMimeType(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0), 'application/msword')).toBe(true);
    expect(contentMatchesMimeType(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml word/document.xml')]), DOCX)).toBe(true);
  });

  it('refuses content that does not match, including a bare ZIP declared as .docx', () => {
    expect(contentMatchesMimeType(Buffer.from('MZ\x90\x00'), 'application/pdf')).toBe(false);
    expect(contentMatchesMimeType(Buffer.from('%PDF-1.7'), 'image/png')).toBe(false);
    expect(contentMatchesMimeType(Buffer.from('%PD'), 'application/pdf')).toBe(false);
    expect(contentMatchesMimeType(Buffer.from(''), 'image/jpeg')).toBe(false);
    expect(contentMatchesMimeType(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/workbook.xml')]), DOCX)).toBe(false);
  });

  it('refuses a type with no known signature, so every allowed type must have one', () => {
    expect(contentMatchesMimeType(Buffer.from('hello'), 'text/plain')).toBe(false);
    for (const type of DEFAULT_ALLOWED_MIME_TYPES) {
      expect(contentMatchesMimeType(Buffer.from('not a signature'), type)).toBe(false);
    }
  });
});
