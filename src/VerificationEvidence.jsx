import { useState } from "react";

const number = value => typeof value === "number" ? value.toFixed(2) : "Unavailable";
const imageUrl = bytes => "data:image/jpeg;base64," + bytes;
const evidenceRows = report => {
  const { cryptography: crypto, fingerprint, alignment, ssim, ela, dwt } = report;
  return [
    ["SHA-256", report.exactHashMatch ? "Exact registration match" : "No exact registration match"],
    ["Publisher signature", crypto.signature ?? "Unavailable"],
    ...(crypto.wallet ? [["Wallet signature", crypto.wallet.address || crypto.wallet.status]] : []),
    ...(report.source?.cid ? [["IPFS CID", report.source.cid]] : []),
    ["Blockchain integrity", crypto.chain == null ? "Unavailable" : crypto.chain ? "Valid" : "Failed"],
    ["Merkle proof", crypto.merkle == null ? "Unavailable" : crypto.merkle ? "Valid" : "Failed"],
    ["Perceptual hash", fingerprint?.uploaded ? [fingerprint.original, fingerprint.uploaded].filter(Boolean).join(" / ") : "Unavailable"],
    ["Hamming distance", fingerprint?.distance == null ? "Unavailable" : `${fingerprint.distance} bits · ${number(fingerprint.similarity)}% fingerprint similarity`],
    ["ORB feature matching", alignment ? `${alignment.validMatches} valid of ${alignment.totalMatches}` : `${(report.examined?.length ?? 0)} candidates examined`],
    ["RANSAC alignment", alignment ? `${alignment.inliers} inliers · ${number(alignment.inlierRatio * 100)}% inliers · ${number(alignment.referenceCoverage)}% reference coverage` : "Unavailable"],
    ["SSIM", ssim ? `${number(ssim.score)} · ${number(ssim.differencePercent)}% of overlap flagged · ${ssim.boxes.length} outlined regions` : "Unavailable"],
    ["Error Level Analysis", ela?.applicable ? `JPEG quality ${ela.jpegQuality} · mean residual ${number(ela.mean)}` : ela?.reason || "Unavailable"],
    ["Haar wavelets", dwt ? dwt.detailDifference == null
      ? Object.entries(dwt.bands).map(([name, band]) => `${name} ${number(band.energy)}`).join(" · ")
      : `Normalized detail difference ${number(dwt.detailDifference)}` : "Unavailable"],
  ];
};

const captions = {
  original: "Registered reference", uploaded: "Uploaded image", aligned: "Aligned upload",
  matches: "ORB inlier correspondences", difference: "SSIM difference map",
  regions: "Significant difference regions", ela: "JPEG compression residuals", wavelet: "Haar sub-band visualization",
};

export default function VerificationEvidence({ report, reportHref }) {
  const [position, setPosition] = useState(50);
  const images = report.visualizations;
  return (
    <div className="border border-rule p-3 space-y-2 text-xs">
      {report.source && <p className="text-mute">{report.source.publisher} · {report.source.registeredAt}</p>}
      <details>
        <summary className="cursor-pointer font-medium">Verification evidence</summary>
        <dl className="space-y-1.5 mt-2">
          {evidenceRows(report).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="shrink-0">{label}</dt><dd className="text-right break-all text-mute">{value}</dd>
            </div>
          ))}
        </dl>
        {report.cryptography.inclusion && (
          <p className="mt-2 break-all font-mono">Merkle root {report.cryptography.inclusion.root}</p>
        )}
        {images.original && images.aligned && (
          <div className="mt-3">
            <div className="relative">
              <img className="w-full" src={imageUrl(images.original)} alt="Registered reference" />
              <img className="absolute inset-0 w-full" src={imageUrl(images.aligned)} alt="Aligned upload"
                style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }} />
            </div>
            <label className="block pt-1">Reference comparison
              <input className="w-full" type="range" min="0" max="100" value={position}
                onChange={event => setPosition(Number(event.target.value))} />
            </label>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2 mt-2">
          {Object.entries(images).map(([name, bytes]) => (
            <figure key={name}>
              <img className="w-full" src={imageUrl(bytes)} alt={captions[name]} loading="lazy" />
              <figcaption className="text-mute">{captions[name]}</figcaption>
            </figure>
          ))}
        </div>
        {report.warnings.map(warning => <p className="text-mute mt-2" key={warning}>{warning}</p>)}
        <p className="text-mute mt-2">{report.configurationVersion} · {number(report.totalTimeMs)} ms</p>
      </details>
      <a href={reportHref} className="underline" download>Download PDF report</a>
    </div>
  );
}
