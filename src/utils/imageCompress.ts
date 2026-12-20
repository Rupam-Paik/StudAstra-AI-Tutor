/**
 * Compress large camera photos client-side before uploading to the AI server.
 * Keeps printed equations sharp (max 1600px long side, JPEG quality 0.84) while
 * reducing 3-8 MB phone photos down to ~200-400 KB for much faster, timeout-free solving.
 */
export async function compressImageIfNeeded(
  file: File,
  maxDimension = 1600,
  quality = 0.84,
): Promise<{ name: string; mimeType: string; data: string; sizeBytes: number }> {
  const isImage = file.type.startsWith('image/');
  const readRaw = () =>
    new Promise<{ name: string; mimeType: string; data: string; sizeBytes: number }>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const b64 = result.includes(',') ? result.split(',')[1] : result;
        resolve({
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          data: b64,
          sizeBytes: file.size,
        });
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });

  // Skip non-images (PDF/Video) and already-small images (< 450 KB)
  if (!isImage || file.size < 450 * 1024) {
    return readRaw();
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        const timer = window.setTimeout(() => reject(new Error('Image load timeout')), 8000);
        el.onload = () => {
          window.clearTimeout(timer);
          resolve(el);
        };
        el.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error('Image decode failed'));
        };
        el.src = objectUrl;
      });

      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        return readRaw();
      }

      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return readRaw();

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const approxBytes = Math.round((b64.length * 3) / 4);

      if (approxBytes < file.size) {
        return {
          name: file.name,
          mimeType: 'image/jpeg',
          data: b64,
          sizeBytes: approxBytes,
        };
      }
      return readRaw();
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readRaw();
  }
}
