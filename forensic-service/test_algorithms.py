import unittest
from pathlib import Path
import sys
import tempfile

import cv2
import numpy as np

from algorithms import align, decode, ela, gray, orb, phash, ssim, wavelet, load_features, serialize_features

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmarks"))
from generate_dataset import illustration


class Algorithms(unittest.TestCase):
    def setUp(self):
        self.rgb = np.asarray(illustration(11))
        self.image = gray(self.rgb)

    def test_hash(self):
        self.assertRegex(phash(self.image), r"^[a-f0-9]{16}$")
        self.assertEqual(phash(self.image), phash(self.image.copy()))

    def test_formats(self):
        with tempfile.TemporaryDirectory() as folder:
            for fmt in ("PNG", "JPEG", "WEBP"):
                file = Path(folder) / fmt
                illustration(11).save(file, format=fmt)
                image, mime = decode(file)
                self.assertEqual(image.shape, (480, 640, 3))
                self.assertEqual(mime, "image/" + fmt.lower())

    def test_orb_and_ransac(self):
        cropped = self.image[48:420, 90:530]
        stats, alignment = align(cropped, self.image, orb(cropped), orb(self.image))
        self.assertEqual(stats["status"], "aligned")
        self.assertGreater(stats["inliers"], 20)
        self.assertGreater(stats["uploadCoverage"], 90)
        self.assertLess(stats["referenceCoverage"], 70)
        self.assertIsNotNone(alignment)

    def test_feature_cache_upper_bound(self):
        points, descriptors = load_features(serialize_features(orb(gray(np.asarray(illustration(37))))))
        self.assertLessEqual(len(points), 1000)
        self.assertEqual(len(points), len(descriptors))

    def test_no_degenerate_match(self):
        blank = np.zeros_like(self.image)
        stats, data = align(blank, self.image, orb(blank), orb(self.image))
        self.assertEqual(stats["status"], "insufficient_features")
        self.assertIsNone(data)

    def test_ssim(self):
        valid = np.ones(self.image.shape, dtype=bool)
        same, _, _ = ssim(self.image, self.image, valid)
        self.assertAlmostEqual(same["score"], 1, places=4)
        edited = self.image.copy()
        edited[100:220, 250:500] = 255
        modified, _, _ = ssim(edited, self.image, valid)
        self.assertLess(modified["score"], 0.98)
        self.assertTrue(modified["boxes"])

    def test_ela(self):
        applicable, residual = ela(self.rgb, "image/jpeg")
        self.assertTrue(applicable["applicable"])
        self.assertGreater(applicable["p99"], 0)
        self.assertEqual(residual.shape, self.image.shape)
        self.assertEqual(ela(self.rgb, "image/png")[0]["applicable"], False)

    def test_dwt(self):
        same, image = wavelet(self.image, self.image)
        self.assertEqual(same["detailDifference"], 0)
        self.assertEqual(set(same["bands"]), {"LL", "LH", "HL", "HH"})
        self.assertEqual(image.shape, self.image.shape)
        edited = cv2.GaussianBlur(self.image, (13, 13), 3)
        changed, _ = wavelet(edited, self.image)
        self.assertGreater(changed["detailDifference"], 0.2)


if __name__ == "__main__":
    unittest.main()
