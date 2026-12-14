"use strict";
const PDFDocument = require("pdfkit");

function writeReport(report, response) {
  const doc = new PDFDocument({ size: "A4", margin: 48, info: {
    Title: "HCMV media verification report",
    Subject: report.verificationId,
  } });
  response.type("application/pdf").attachment(`HCMV-${report.verificationId}.pdf`);
  doc.pipe(response);
  doc.fontSize(20).text("HCMV Media Verification");
  doc.moveDown(0.4).fontSize(10).text(report.verificationId).text(report.verifiedAt);
  doc.moveDown().fontSize(15).text(report.verdict.replaceAll("_", " "));
  doc.fontSize(10).moveDown(0.3).text(report.explanation);
  const sections = [
    ["Uploaded media", { filename: report.file_name, mime: report.mediaType, bytes: report.file_size, SHA256: report.file_hash, exact: report.exactHashMatch }],
    ["Registered source", report.source],
    ["Ledger and publisher evidence", { ...report.cryptography, blockHash: report.block?.block_hash ?? null }],
    ["Perceptual fingerprint and Hamming distance", report.fingerprint],
    ["ORB and RANSAC", report.alignment],
    ["SSIM structural comparison", report.ssim],
    ["Error Level Analysis", report.ela],
    ["Haar wavelet comparison", report.dwt],
    ["Processing times in milliseconds", { total: Number(report.totalTimeMs.toFixed(2)), ...report.timesMs }],
    ["Configuration and limitations", { version: report.configurationVersion, limitations: report.warnings }],
  ];
  for (const [heading, value] of sections) {
    doc.moveDown().fontSize(13).text(heading);
    doc.fontSize(9).text(value == null ? "Unavailable" : JSON.stringify(value, null, 2));
  }
  for (const [name, encoded] of Object.entries(report.visualizations)) {
    doc.addPage().fontSize(14).text(name.charAt(0).toUpperCase() + name.slice(1));
    doc.moveDown().image(Buffer.from(encoded, "base64"), { fit: [475, 620], align: "center" });
  }
  doc.end();
}
module.exports = { writeReport };
