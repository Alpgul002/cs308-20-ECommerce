import { HttpError } from "./errors.js";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // Same limit as the CHECK on support_attachments.
const startsWith = (bytes, text, at = 0) => bytes.toString("latin1", at, at + text.length) === text;

// The type comes from the file's own first bytes, never from its name or what the browser claims,
// so a web page renamed to photo.png cannot be stored and opened from the shop's address.
const TYPES = [
  ["application/pdf", (b) => startsWith(b, "%PDF-")],
  ["image/png", (b) => startsWith(b, "\x89PNG\r\n\x1a\n")],
  ["image/jpeg", (b) => startsWith(b, "\xff\xd8\xff")],
  ["image/gif", (b) => startsWith(b, "GIF87a") || startsWith(b, "GIF89a")],
  ["image/webp", (b) => startsWith(b, "RIFF") && startsWith(b, "WEBP", 8)],
  ["video/webm", (b) => startsWith(b, "\x1a\x45\xdf\xa3")],
  ["video/quicktime", (b) => startsWith(b, "ftypqt", 4)],
  ["video/mp4", (b) => startsWith(b, "ftyp", 4)]
];

function cleanName(header) {
  let name = "";
  try { name = decodeURIComponent(header ?? ""); } catch { /* A broken name falls back below. */ }
  return name.replace(/[\p{Cc}\p{Cf}\\/]/gu, "").trim().slice(-150) || "file";
}

/** Checks an uploaded file: the raw request body and the URL-encoded X-File-Name header. */
export function readUpload(content, nameHeader) {
  if (!Buffer.isBuffer(content) || !content.length) throw new HttpError(400, "Choose a file to send.");
  const mediaType = TYPES.find(([, matches]) => matches(content))?.[0];
  if (!mediaType) throw new HttpError(400, "Only PDF, image and video files can be sent.");
  return { name: cleanName(nameHeader), mediaType, content };
}
