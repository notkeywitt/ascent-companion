/** What /api/ocr-serial (a paid Claude vision call) accepts: a real image, under 8 MB decoded. */
export const OCR_MAX_BYTES = 8_000_000;
const OCR_MIME = /^image\/(jpeg|jpg|png|webp|heic|heif|gif)$/i;

/** The error to send back, or "" when the image may go to Claude. */
export function ocrImageProblem(mimeType: string, byteLength: number): string {
  if (!OCR_MIME.test(mimeType.trim())) return "Send a JPEG, PNG, WebP, HEIC or GIF image.";
  if (!byteLength) return "Empty image.";
  if (byteLength > OCR_MAX_BYTES) return "Image too large (8 MB maximum).";
  return "";
}
