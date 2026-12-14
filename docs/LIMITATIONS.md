# Limitations

- Exact registration proves byte equality and verifies publisher provenance under the installed trust policy. Media content may depict a staged or misleading event.
- The local ledger is tamper-evident under independent inspection. It has no decentralized consensus or externally pinned checkpoint. Historical version 1 timestamps were never committed to block hashes.
- Classical image methods work best with textured, overlapping references and a plausible global transform. Heavy recropping, overlays, large photometric changes, repeated texture and local warps can evade detection or cause ambiguity.
- Initial thresholds and results are specific to a small procedural image benchmark. Normal editorial changes can be flagged as potential tampering.
- ELA applies to JPEG and describes recompression residuals. Reference-free DWT describes frequency energy only.
- At most 500 recent references enter pHash ranking, and at most 10 geometry candidates are analyzed. Older or visually distant registrations can be missed.
- Videos, audio, PDFs, documents, archives, other image formats, and files with unknown or missing extensions support exact-byte verification. Recognized headers label the format. Exact-byte results describe bytes and do not assess playback, document contents, or visual alterations. The upload limit is 20 MiB.
- Report and reference retention quotas, multi-node session storage, MFA, external key custody and independent blockchain anchoring remain future work.
