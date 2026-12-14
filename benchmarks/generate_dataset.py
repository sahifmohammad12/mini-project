"""Generate original geometric illustrations and controlled transformations."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance


def illustration(seed):
    rng = np.random.default_rng(seed)
    image = Image.new("RGB", (640, 480), tuple(int(x) for x in rng.integers(35, 160, 3)))
    draw = ImageDraw.Draw(image)
    for i in range(260):
        x, y = (int(n) for n in rng.integers([0, 0], [640, 480]))
        width, height = (int(n) for n in rng.integers(7, 78, 2))
        color = tuple(int(n) for n in rng.integers(10, 246, 3))
        if i % 3 == 0:
            draw.ellipse((x, y, x + width, y + height), fill=color, outline="white")
        elif i % 3 == 1:
            draw.polygon([(x, y), (x + width, y + height // 2), (x + width // 4, y + height)], fill=color)
        else:
            draw.line([(x, y), (x + width, y + height), (x - width, y + height)], fill=color, width=3)
        if i % 9 == 0:
            draw.text((x, y), f"{seed}:{i}", fill="white", stroke_width=1, stroke_fill="black")
    return image


def create_dataset(directory, fresh_evaluation=False):
    directory.mkdir(parents=True, exist_ok=True)
    manifest = []
    evaluation_seeds = [67, 79, 83] if fresh_evaluation else [37, 51, 61]
    for split, seeds in [("calibration", [11, 23]), ("evaluation", evaluation_seeds)]:
        for seed in seeds:
            name = f"{split}-{seed}"
            image = illustration(seed)
            original = directory / f"{name}-original.png"
            image.save(original)
            manifest.append(dict(split=split, source=original.name, file=original.name,
                                 transformation="identity", category="exact", seed=seed))
            variants = [
                ("jpeg90", image, "jpg", {"quality": 90}, "derivative"),
                ("jpeg65", image, "jpg", {"quality": 65}, "derivative"),
                ("resized", image.resize((480, 360), Image.Resampling.LANCZOS), "png", {}, "derivative"),
                ("webp", image, "webp", {"lossless": True}, "derivative"),
                ("brightness", ImageEnhance.Brightness(image).enhance(1.09), "png", {}, "derivative"),
                ("contrast", ImageEnhance.Contrast(image).enhance(1.12), "png", {}, "derivative"),
                ("crop", image.crop((75, 125, 625, 427)), "png", {}, "derivative"),
                ("rotation", image.rotate(18, Image.Resampling.BICUBIC), "png", {}, "derivative"),
            ]
            src = np.float32([[0, 0], [639, 0], [639, 479], [0, 479]])
            dst = np.float32([[38, 25], [604, 12], [638, 461], [12, 452]])
            perspective = cv2.warpPerspective(np.asarray(image), cv2.getPerspectiveTransform(src, dst), (640, 480))
            variants.append(("perspective", Image.fromarray(perspective), "png", {}, "derivative"))
            for operation in ("text", "watermark", "insert", "remove", "copy-move", "replacement"):
                edited = image.copy()
                draw = ImageDraw.Draw(edited)
                if operation == "text":
                    draw.rectangle((300, 210, 565, 285), fill="white")
                    draw.text((315, 232), "CHANGED HEADLINE", fill="black")
                elif operation == "watermark":
                    draw.text((40, 390), "WATERMARK", fill="white", stroke_width=1, stroke_fill="black")
                elif operation == "insert":
                    draw.ellipse((325, 110, 530, 304), fill="white", outline="black", width=4)
                elif operation == "remove":
                    draw.rectangle((110, 190, 280, 345), fill=image.getpixel((109, 190)))
                elif operation == "copy-move":
                    edited.paste(image.crop((55, 45, 250, 210)), (350, 225))
                else:
                    edited.paste(illustration(seed + 101).crop((90, 50, 310, 240)), (210, 120))
                variants.append((operation, edited, "png", {}, "modified"))
            for variant, transformed, extension, options, category in variants:
                destination = directory / f"{name}-{variant}.{extension}"
                transformed.save(destination, **options)
                manifest.append(dict(split=split, source=original.name, file=destination.name,
                                     transformation=variant, category=category, seed=seed))
        for i in range(2):
            seed = seeds[0] + 1000 + i
            destination = directory / f"{split}-unrelated-{i}.png"
            illustration(seed).save(destination)
            manifest.append(dict(split=split, source=None, file=destination.name,
                                 transformation="independent illustration", category="unrelated", seed=seed))
        invalid = directory / f"{split}-corrupted.png"
        invalid.write_bytes(b"\x89PNG\r\n\x1a\ncorrupted")
        manifest.append(dict(split=split, source=None, file=invalid.name, transformation="invalid PNG header/body",
                             category="invalid", seed=None))
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("benchmarks/dataset"))
    parser.add_argument("--fresh-evaluation", action="store_true")
    args = parser.parse_args()
    create_dataset(args.output, args.fresh_evaluation)
