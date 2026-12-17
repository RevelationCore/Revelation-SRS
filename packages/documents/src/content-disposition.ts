/** Attachment header with a safe ASCII fallback and an RFC 5987 UTF-8 filename. */
export function attachmentDisposition(filename: string): string {
  // A download name is a single filename, never a path or a header fragment.
  const safe = filename.replace(/[\x00-\x1f\x7f/\\]/g, '_') || 'download';
  const fallback = safe.replace(/[^\x20-\x7e]|["%]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
