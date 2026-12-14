"""Bounded, CPU-only image processing for HCMV."""
import base64
import io
import time

import cv2
import numpy as np
import pywt
from PIL import Image, ImageOps
from scipy.fft import dctn
from skimage.metrics import structural_similarity

Image.MAX_IMAGE_PIXELS = 12_000_000
cv2.setNumThreads(1)
LIMIT = 960
FEATURE_LIMIT = 1000
DIFFERENCE = 0.18
MIN_COMPONENT = 0.001
FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


class ImageAnalysisUnavailable(ValueError):
    """An image that can be handled as opaque bytes without decoding pixels."""


def decode(path):
    with Image.open(path, formats=list(FORMATS)) as original:
        media_type = FORMATS[original.format]
        if original.width * original.height > Image.MAX_IMAGE_PIXELS or min(original.size) < 16:
            raise ImageAnalysisUnavailable("Image dimensions are outside forensic limits")
        if getattr(original, "n_frames", 1) != 1:
            raise ImageAnalysisUnavailable("Animated images are handled with exact-byte verification")
        corrected = ImageOps.exif_transpose(original).convert("RGBA")
        background = Image.new("RGBA", corrected.size, "white")
        background.alpha_composite(corrected)
        rgb = background.convert("RGB")
        rgb.thumbnail((LIMIT, LIMIT), Image.Resampling.LANCZOS)
        return np.asarray(rgb), media_type


def gray(rgb):
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)


def phash(image):
    resized = cv2.resize(image, (32, 32), interpolation=cv2.INTER_AREA)
    low = dctn(resized.astype(np.float64), norm="ortho")[:8, :8].flatten()
    bits = low > np.median(low[1:])
    return np.packbits(bits).tobytes().hex()


def orb(image):
    detector = cv2.ORB_create(nfeatures=FEATURE_LIMIT, fastThreshold=12)
    points, descriptors = detector.detectAndCompute(image, None)
    coordinates = np.asarray([point.pt for point in points[:FEATURE_LIMIT]], dtype=np.float32).reshape(-1, 2)
    return coordinates, descriptors[:FEATURE_LIMIT] if descriptors is not None else None


def serialize_features(features):
    points, desc = features
    return {"points": points.tolist(), "data": base64.b64encode(desc.tobytes()).decode() if desc is not None else None}


def load_features(data):
    if not data:
        return None
    points = np.asarray(data["points"], dtype=np.float32).reshape(-1, 2)
    if len(points) > FEATURE_LIMIT or not np.isfinite(points).all():
        raise ValueError("Invalid cached keypoints")
    desc = np.frombuffer(base64.b64decode(data["data"], validate=True), dtype=np.uint8).reshape(-1, 32) if data["data"] else None
    if desc is not None and len(desc) != len(points):
        raise ValueError("Invalid cached descriptors")
    return points, desc


def matches(query, reference):
    if query is None or reference is None or min(len(query), len(reference)) < 2:
        return 0, []
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    forward = matcher.knnMatch(query, reference, k=2)
    backward = matcher.knnMatch(reference, query, k=2)
    reverse = {a.queryIdx: a.trainIdx for a, b in backward if a.distance < 0.77 * b.distance}
    good = [a for a, b in forward if a.distance <= 70 and a.distance < 0.77 * b.distance
            and reverse.get(a.trainIdx) == a.queryIdx]
    return len(forward), good


def corners(shape):
    height, width = shape[:2]
    return np.float32([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]])


def content_mask(image):
    # Large near-black corner components can be padding from a geometric export.
    # Retain dark image content when the mask would remove a large part of the upload.
    count, labels, stats, _ = cv2.connectedComponentsWithStats((image <= 5).astype(np.uint8))
    corner_labels = {labels[0, 0], labels[0, -1], labels[-1, 0], labels[-1, -1]}
    discard = np.zeros(count, dtype=bool)
    for identifier in corner_labels - {0}:
        if stats[identifier, cv2.CC_STAT_AREA] >= 0.01 * image.size:
            discard[identifier] = True
    padding = discard[labels]
    if padding.mean() > 0.35:
        return np.ones(image.shape, dtype=np.uint8)
    return (~padding).astype(np.uint8)


def align(upload, reference, query_features, ref_features, clock=None):
    query_points, query_desc = query_features
    ref_points, ref_desc = ref_features
    start = time.perf_counter()
    total, good = matches(query_desc, ref_desc)
    if clock is not None:
        clock["descriptorMatching"] = (time.perf_counter() - start) * 1000
    info = {"status": "insufficient_features", "totalMatches": total, "validMatches": len(good),
            "inliers": 0, "inlierRatio": None, "transform": None,
            "uploadCoverage": None, "referenceCoverage": None}
    if len(good) < 12:
        return info, None
    src = np.float32([query_points[m.queryIdx] for m in good])
    dst = np.float32([ref_points[m.trainIdx] for m in good])
    cv2.setRNGSeed(3101)
    start = time.perf_counter()
    matrix, mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.0, maxIters=1800, confidence=0.995)
    if clock is not None:
        clock["ransac"] = (time.perf_counter() - start) * 1000
    info["status"] = "rejected_geometry"
    if matrix is None or mask is None or not np.isfinite(matrix).all():
        return info, None
    selected = mask.ravel().astype(bool)
    count = int(selected.sum())
    ratio = count / len(good)
    info.update(inliers=count, inlierRatio=ratio)
    if count < 10 or ratio < 0.45:
        return info, None
    upload_quad = corners(upload.shape)
    ref_quad = corners(reference.shape)
    denominator = upload_quad @ matrix[2, :2] + matrix[2, 2]
    if np.any(denominator <= 0.1) or np.max(denominator) / np.min(denominator) > 5:
        return info, None
    mapped = cv2.perspectiveTransform(upload_quad.reshape(-1, 1, 2), matrix).reshape(-1, 2)
    mapped_area = cv2.contourArea(mapped, oriented=True)
    reference_area = cv2.contourArea(ref_quad)
    if not cv2.isContourConvex(mapped) or not 0.08 * reference_area <= mapped_area <= 12 * reference_area:
        return info, None
    for points, image in [(src[selected], upload), (dst[selected], reference)]:
        if cv2.contourArea(cv2.convexHull(points)) < image.shape[0] * image.shape[1] * 0.015:
            return info, None
    intersection, intersection_polygon = cv2.intersectConvexConvex(mapped, ref_quad)
    reference_coverage = intersection / reference_area
    if intersection_polygon is None or reference_coverage < 0.15:
        return info, None
    inverse = np.linalg.inv(matrix)
    overlap_in_upload = cv2.perspectiveTransform(intersection_polygon, inverse)
    upload_coverage = cv2.contourArea(overlap_in_upload) / cv2.contourArea(upload_quad)
    if not np.isfinite(upload_coverage) or upload_coverage < 0.15:
        return info, None
    size = (reference.shape[1], reference.shape[0])
    aligned = cv2.warpPerspective(upload, matrix, size)
    source_valid = content_mask(upload) if np.max(np.abs(matrix[[0, 1], [1, 0]])) > 0.03 else np.ones(upload.shape, np.uint8)
    valid = cv2.warpPerspective(source_valid, matrix, size, flags=cv2.INTER_NEAREST)
    reference_coverage = min(reference_coverage, valid.sum() / reference.size)
    if reference_coverage < 0.15:
        return info, None
    valid = cv2.erode(valid, np.ones((19, 19), np.uint8), borderType=cv2.BORDER_CONSTANT, borderValue=0).astype(bool)
    if valid.sum() < 256:
        return info, None
    info.update(status="aligned", transform=matrix.tolist(),
                uploadCoverage=min(100., 100 * upload_coverage),
                referenceCoverage=min(100., 100 * reference_coverage))
    return info, (aligned, valid, src[selected], dst[selected], matrix)


def normalize_lighting(query, reference, valid):
    q10, q90 = np.percentile(query[valid], [10, 90])
    r10, r90 = np.percentile(reference[valid], [10, 90])
    gain = float(np.clip((r90 - r10) / max(q90 - q10, 1), 0.8, 1.25))
    offset = float(np.clip(np.median(reference[valid]) - gain * np.median(query[valid]), -30, 30))
    return np.clip(query.astype(np.float32) * gain + offset, 0, 255), gain, offset


def ssim(query, reference, valid, resampled=False):
    _, original_map = structural_similarity(reference, query, data_range=255,
        gaussian_weights=True, sigma=1.5, use_sample_covariance=False, full=True)
    normalized, gain, offset = normalize_lighting(query, reference, valid)
    comparison_reference = reference.astype(np.float32)
    comparison_query = normalized
    if resampled:
        comparison_reference = cv2.GaussianBlur(comparison_reference, (7, 7), 1.1)
        comparison_query = cv2.GaussianBlur(normalized, (7, 7), 1.1)
    _, similarity = structural_similarity(comparison_reference, comparison_query, data_range=255,
        gaussian_weights=True, sigma=1.5, use_sample_covariance=False, full=True)
    difference = np.where(valid, np.clip(1 - similarity, 0, 1), 0)
    binary = cv2.morphologyEx((difference > DIFFERENCE).astype(np.uint8), cv2.MORPH_OPEN,
                              np.ones((5, 5), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(binary)
    areas = stats[:, cv2.CC_STAT_AREA]
    keep = areas >= max(20, valid.sum() * MIN_COMPONENT)
    keep[0] = False
    regions = sorted((int(areas[i]), stats[i, :4].astype(int).tolist())
                     for i in range(1, count) if keep[i])
    result = {"score": float(similarity[valid].mean()), "rawScore": float(original_map[valid].mean()),
              "gain": gain, "offset": offset, "resamplingFilterApplied": bool(resampled), "differencePercent": float(100 * keep[labels].sum() / valid.sum()),
              "boxes": [box for _, box in reversed(regions[-20:])], "mapWidth": query.shape[1],
              "mapHeight": query.shape[0], "threshold": DIFFERENCE}
    return result, difference, normalized


def subbands(image):
    ll, (lh, hl, hh) = pywt.dwt2(image.astype(np.float32) / 255, "haar", mode="periodization")
    return dict(zip(("LL", "LH", "HL", "HH"), (ll, lh, hl, hh)))


def wavelet(image, reference=None, mask=None):
    bands = subbands(image)
    ref_bands = subbands(reference) if reference is not None else None
    valid = np.ones(bands["LL"].shape, dtype=bool)
    if mask is not None:
        pad = np.pad(mask, ((0, mask.shape[0] % 2), (0, mask.shape[1] % 2)), constant_values=False)
        valid = pad.reshape(pad.shape[0] // 2, 2, pad.shape[1] // 2, 2).all(axis=(1, 3))
    if not valid.any():
        return None, None
    stats = {}
    images = []
    for name, band in bands.items():
        stats[name] = {"energy": float(np.mean(band[valid] ** 2))}
        detail = np.abs(band)
        if ref_bands is not None:
            reference_band = ref_bands[name]
            residual = band - reference_band
            detail = np.abs(residual)
            stats[name]["referenceEnergy"] = float(np.mean(reference_band[valid] ** 2))
            stats[name]["normalizedDifference"] = float(
                np.sqrt(np.mean(residual[valid] ** 2)) /
                max(0.04, np.sqrt(np.mean(reference_band[valid] ** 2))))
        images.append(np.where(valid, detail, 0))
    composite = np.block([[images[0], images[1]], [images[2], images[3]]])
    details = [stats[name]["normalizedDifference"] for name in ("LH", "HL", "HH")] if ref_bands is not None else []
    return {"wavelet": "Haar", "bands": stats, "detailDifference": float(np.mean(details)) if details else None}, composite


def ela(rgb, media_type):
    if media_type != "image/jpeg":
        return {"applicable": False, "reason": "JPEG required"}, None
    encoded = io.BytesIO()
    Image.fromarray(rgb).save(encoded, format="JPEG", quality=90)
    encoded.seek(0)
    with Image.open(encoded) as compressed:
        residual = np.abs(rgb.astype(np.int16) - np.asarray(compressed).astype(np.int16)).mean(axis=2)
    scale = float(max(1, np.percentile(residual, 99)))
    return {"applicable": True, "jpegQuality": 90, "mean": float(residual.mean()),
            "standardDeviation": float(residual.std()), "p99": float(np.percentile(residual, 99)),
            "maximum": float(residual.max()), "interpretation": "Supporting compression indicator"}, residual / scale


def visual(image):
    if image.ndim == 2 and image.dtype != np.uint8:
        image = cv2.applyColorMap(np.uint8(np.clip(image, 0, 1) * 255), cv2.COLORMAP_TURBO)
        image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    output = io.BytesIO()
    picture = Image.fromarray(image)
    picture.thumbnail((480, 480))
    picture.save(output, format="JPEG", quality=75)
    return base64.b64encode(output.getvalue()).decode()


def feature_visual(upload, reference, src, dst):
    height = max(upload.shape[0], reference.shape[0])
    width = upload.shape[1]
    canvas = np.zeros((height, width + reference.shape[1], 3), np.uint8)
    canvas[:upload.shape[0], :width] = upload
    canvas[:reference.shape[0], width:] = reference
    for a, b in zip(src[:60], dst[:60]):
        cv2.line(canvas, tuple(a.astype(int)), tuple((b + [width, 0]).astype(int)), (0, 230, 150), 1)
    return canvas


def run(request):
    times = {}

    def timed(name, function, *args):
        start = time.perf_counter()
        result = function(*args)
        times[name] = round((time.perf_counter() - start) * 1000, 3)
        return result

    rgb, media_type = timed("decode", decode, request["upload"])
    image = gray(rgb)
    if request["operation"] == "validate":
        return {"mediaType": media_type, "timesMs": times}
    fingerprint = timed("phash", phash, image)
    result = {"mediaType": media_type, "phash": fingerprint, "timesMs": times}
    if request["operation"] == "fingerprint":
        if request.get("cacheFeatures"):
            result["features"] = serialize_features(timed("orb", orb, image))
        return result
    query_features = timed("orb", orb, image)
    examined = []
    best = None
    for candidate in request["candidates"][:10]:
        started = time.perf_counter()
        ref_rgb, _ = decode(candidate["path"])
        reference = gray(ref_rgb)
        try:
            ref_features = load_features(candidate.get("features"))
        except (ValueError, TypeError, KeyError):
            ref_features = None
        ref_features = ref_features or orb(reference)
        component_times = {}
        alignment, data = align(image, reference, query_features, ref_features, component_times)
        for algorithm, elapsed in component_times.items():
            times[algorithm] = times.get(algorithm, 0) + elapsed
        examined.append({"mediaId": candidate["mediaId"], "alignment": alignment})
        times["geometry:" + candidate["mediaId"]] = round((time.perf_counter() - started) * 1000, 3)
        if data is not None and (best is None or alignment["inliers"] > best[0]["inliers"]):
            best = (alignment, data, candidate["mediaId"], reference, ref_rgb)
    result["examined"] = examined
    if media_type == "image/jpeg":
        result["ela"], residual = timed("ela", ela, rgb, media_type)
    else:
        result["ela"], residual = ela(rgb, media_type)
    result["visualizations"] = {"uploaded": visual(rgb)}
    if residual is not None:
        result["visualizations"]["ela"] = visual(residual)
    if best is None:
        result["dwt"], wave = timed("dwt", wavelet, image)
        result["visualizations"]["wavelet"] = visual(wave * 4)
        return result
    alignment, (aligned, valid, src, dst, matrix), media_id, reference, ref_rgb = best
    result.update(alignment=alignment, mediaId=media_id)
    resampled = np.max(np.abs(matrix[:2, :2] - np.eye(2))) > 0.04 or np.max(np.abs(matrix[2, :2])) > 0.00003
    result["ssim"], difference, normalized = timed("ssim", ssim, aligned, reference, valid, resampled)
    result["dwt"], wave = timed("dwt", wavelet, normalized, reference, valid)
    overlay = ref_rgb.copy()
    for x, y, width, height in result["ssim"]["boxes"]:
        cv2.rectangle(overlay, (x, y), (x + width, y + height), (255, 40, 40), 2)
    aligned_rgb = cv2.warpPerspective(rgb, matrix, (reference.shape[1], reference.shape[0]))
    result["visualizations"].update(original=visual(ref_rgb), aligned=visual(aligned_rgb),
        matches=visual(feature_visual(rgb, ref_rgb, src, dst)), difference=visual(difference),
        regions=visual(overlay), wavelet=visual(wave * 8))
    return result
