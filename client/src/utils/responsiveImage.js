// A bounded set of shared widths avoids a transformation for every viewport/DPR.
const WIDTHS = [320, 640, 960];
export function cloudinaryImage(src, width) {
  if (!src || !WIDTHS.includes(width)) return src;
  try {
    const url = new URL(src);
    // Leave signed, non-image and already-transformed URLs unchanged.
    if (url.hostname !== 'res.cloudinary.com' || !/^\/[^/]+\/image\/upload\/v\d+\//.test(url.pathname)) return src;
    url.pathname = url.pathname.replace('/image/upload/', `/image/upload/c_limit,w_${width},q_auto:good,f_auto/`);
    return url.toString();
  } catch { return src; }
}
export function responsiveImage(src, { sizes = '(max-width: 600px) 100vw, (max-width: 900px) 50vw, 33vw', priority = false, thumbnail = false } = {}) {
  const optimized = cloudinaryImage(src, thumbnail ? 320 : 640);
  return {
    src: optimized,
    ...(optimized !== src ? { srcSet: (thumbnail ? [320] : WIDTHS).map(w => `${cloudinaryImage(src, w)} ${w}w`).join(', '), sizes } : {}),
    loading: priority ? 'eager' : 'lazy',
    decoding: 'async',
    fetchPriority: priority ? 'high' : 'auto',
    onError: event => {
      const img = event.currentTarget;
      img.removeAttribute('srcset');
      if (img.dataset.originalRetry !== src && optimized !== src) {
        img.dataset.originalRetry = src;
        img.src = src;
      } else if (!img.src.endsWith('/logo192.png')) img.src = '/logo192.png';
    },
  };
}
export function videoPoster(src, mobile) {
  try {
    const url = new URL(src);
    if (url.hostname !== 'res.cloudinary.com' || !/^\/[^/]+\/video\/upload\/v\d+\//.test(url.pathname)) return undefined;
    url.pathname = url.pathname.replace('/video/upload/', `/video/upload/so_0,c_limit,w_${mobile ? 480 : 960},q_auto:good,f_jpg/`).replace(/\.[^/.]+$/, '.jpg');
    return url.toString();
  } catch { return undefined; }
}
