import { describe, expect, it } from 'vitest';

import { attachmentDisposition } from '../src/content-disposition.js';

describe('attachmentDisposition', () => {
  it('includes a quoted ASCII fallback and UTF-8 name', () => {
    expect(attachmentDisposition('résumé.pdf')).toBe('attachment; filename="r_sum_.pdf"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.pdf');
  });
  it('encodes quotes and RFC 5987 reserved characters', () => {
    expect(attachmentDisposition('report "final" (1)\'*.pdf')).toBe('attachment; filename="report _final_ (1)\'*.pdf"; filename*=UTF-8\'\'report%20%22final%22%20%281%29%27%2A.pdf');
  });
  it('removes CR/LF and path separators from both names', () => {
    expect(attachmentDisposition('../folder\\file\r\n.pdf')).toBe('attachment; filename=".._folder_file__.pdf"; filename*=UTF-8\'\'.._folder_file__.pdf');
  });
  it('provides a name for empty input and avoids percent escapes in the fallback', () => {
    expect(attachmentDisposition('')).toContain('filename="download"');
    expect(attachmentDisposition('%22.pdf')).toBe('attachment; filename="_22.pdf"; filename*=UTF-8\'\'%2522.pdf');
  });
});
