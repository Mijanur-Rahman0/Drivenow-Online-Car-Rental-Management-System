import base64
import io
from pathlib import Path


def encode_image_data(source, content_type=None):
    """Convert an uploaded file or filesystem Path into a compact base64 Data URI."""
    if not source:
        return None

    try:
        if isinstance(source, (str, Path)):
            raw = Path(source).read_bytes()
        else:
            source.seek(0)
            raw = source.read()
            source.seek(0)
    except Exception:
        return None

    try:
        from PIL import Image
        img = Image.open(io.BytesIO(raw))
        img.thumbnail((1000, 1000))
        buf = io.BytesIO()
        if img.mode in ('RGBA', 'LA', 'P'):
            img.save(buf, format='PNG', optimize=True)
            mime = 'image/png'
        else:
            img = img.convert('RGB')
            img.save(buf, format='JPEG', quality=82, optimize=True)
            mime = 'image/jpeg'
        b64 = base64.b64encode(buf.getvalue()).decode('ascii')
        return f'data:{mime};base64,{b64}'
    except Exception:
        mime = content_type or getattr(source, 'content_type', None) or 'image/jpeg'
        b64 = base64.b64encode(raw).decode('ascii')
        return f'data:{mime};base64,{b64}'
