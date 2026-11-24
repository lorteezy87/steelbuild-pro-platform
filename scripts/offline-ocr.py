"""Local title-block OCR. Input/output are JSON over pipes; no network or saved crops."""
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import warnings

from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 8_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)


def check():
    if not shutil.which('tesseract'):
        raise ValueError('Tesseract is not installed')
    result = subprocess.run(['tesseract', '--list-langs'], capture_output=True, text=True, timeout=10, check=True)
    if 'eng' not in result.stdout.split():
        raise ValueError('The English OCR model is not installed')


def recognize(encoded):
    if not isinstance(encoded, str) or len(encoded) > 8_000_000:
        raise ValueError('Invalid crop size')
    raw = base64.b64decode(encoded, validate=True)
    with Image.open(io.BytesIO(raw)) as original:
        if original.format not in ('JPEG', 'PNG', 'WEBP'):
            raise ValueError('Use a JPEG, PNG or WebP crop')
        original.load()
        image = ImageOps.exif_transpose(original).convert('RGB')
        image.thumbnail((4000, 4000))
        image = ImageOps.autocontrast(ImageOps.grayscale(image))
        # White margin helps characters at the edge of a tightly marked box.
        image = ImageOps.expand(image, border=20, fill=255)
        data = io.BytesIO()
        image.save(data, format='PNG')
    result = subprocess.run(
        ['tesseract', 'stdin', 'stdout', '-l', 'eng', '--oem', '1', '--psm', '6', 'tsv'],
        input=data.getvalue(), capture_output=True, timeout=25,
        env={**os.environ, 'OMP_THREAD_LIMIT': '2'}, check=True,
    )
    lines = {}
    confidences = []
    for row in result.stdout.decode('utf-8').splitlines()[1:]:
        fields = row.split('\t', 11)
        if len(fields) != 12 or fields[0] != '5':
            continue
        confidence = float(fields[10])
        text = fields[11].strip()
        if text and confidence >= 20:
            lines.setdefault(tuple(fields[1:5]), []).append(text)
            confidences.append(confidence / 100)
    return {'text': '\n'.join(' '.join(words) for words in lines.values())[:4000],
            'confidence': sum(confidences) / len(confidences) if confidences else 0}


try:
    check()
    if '--check' in sys.argv:
        print(json.dumps({'available': True, 'engine': 'Tesseract LSTM (English)'}))
    else:
        payload = json.loads(sys.stdin.buffer.read(24_001_000))
        crops = payload.get('crops')
        if not isinstance(crops, list) or len(crops) != 3:
            raise ValueError('Exactly three title-block crops are required')
        print(json.dumps({'results': [recognize(crop) for crop in crops]}))
except Exception as error:
    # Never echo image data, command inputs or OCR text into server logs.
    print(json.dumps({'error': 'Local OCR could not process the crop. Check the image or OCR installation.',
                      'kind': type(error).__name__}))
    sys.exit(1)
