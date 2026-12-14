"use strict";

const GENERIC = "application/octet-stream";
const IMAGE_FORENSICS = new Set(["image/jpeg", "image/png", "image/webp"]);

// Labels describe a recognized header. Unknown files are kept as opaque bytes,
// and names and client MIME headers never select an image decoder.
function detectMediaType(header) {
  const hex = (end) => header.subarray(0, end).toString("hex");
  const ascii = (start, end) => header.toString("latin1", start, end);
  if (hex(3) === "ffd8ff") return "image/jpeg";
  if (hex(8) === "89504e470d0a1a0a") return "image/png";
  if (ascii(0, 4) === "RIFF") {
    const type = ascii(8, 12);
    if (type === "WEBP") return "image/webp";
    if (type === "WAVE") return "audio/wav";
    if (type === "AVI ") return "video/x-msvideo";
  }
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (["49492a00", "4d4d002a", "49492b00", "4d4d002b"].includes(hex(4))) return "image/tiff";
  if (ascii(0, 2) === "BM") return "image/bmp";
  if (hex(4) === "00000100") return "image/x-icon";
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (["avif", "avis"].includes(brand)) return "image/avif";
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) return "image/heic";
    if (["mif1", "msf1"].includes(brand)) return "image/heif";
    if (brand === "qt  ") return "video/quicktime";
    if (["M4A ", "M4B ", "M4P "].includes(brand)) return "audio/mp4";
    if (["isom", "iso2", "mp41", "mp42", "avc1", "M4V ", "dash", "MSNV"].includes(brand)) return "video/mp4";
    return GENERIC;
  }
  if (hex(4) === "1a45dfa3") {
    if (header.includes(Buffer.from("webm"))) return "video/webm";
    if (header.includes(Buffer.from("matroska"))) return "video/x-matroska";
    return GENERIC;
  }
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (ascii(0, 3) === "ID3") return "audio/mpeg";
  if (ascii(0, 4) === "fLaC") return "audio/flac";
  if (ascii(0, 4) === "OggS") return "application/ogg";
  if (["504b0304", "504b0506", "504b0708"].includes(hex(4))) return "application/zip";
  return GENERIC;
}

const supportsImageForensics = mediaType => IMAGE_FORENSICS.has(mediaType);
module.exports = { detectMediaType, supportsImageForensics };
