"""Private JSON/stdin worker. The Node process owns its temporary files."""
import json
import sys

from PIL import Image, UnidentifiedImageError

from algorithms import run, ImageAnalysisUnavailable


def main():
    while line := sys.stdin.readline(2_000_001):
        process(line)


def process(line):
    request = json.loads(line)
    if request.get("operation") == "health":
        print('{"status":"ok"}', flush=True)
        return
    try:
        result = run(request)
    except (ImageAnalysisUnavailable, Image.DecompressionBombError):
        print('{"analysisUnavailable":true}', flush=True)
        return
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError):
        print('{"error":"INVALID_IMAGE"}', flush=True)
        return
    print(json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
