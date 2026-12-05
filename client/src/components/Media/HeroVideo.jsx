import React, { useEffect, useRef, useState } from 'react';
import { videoPoster } from '../../utils/responsiveImage';

export default function HeroVideo({ desktopSrc, mobileSrc }) {
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState('');
  const videoRef = useRef(null);
  // One element/source, rather than downloading two videos hidden with CSS.
  const src = mobile ? (mobileSrc || desktopSrc) : desktopSrc;
  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (videoRef.current) observer.observe(videoRef.current);
    return () => observer.disconnect();
  }, [src]);
  useEffect(() => {
    // Give the foreground image/text a head start; keep the existing autoplay design.
    const timer = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (visible && ready) { setLoadedSrc(src); video.play().catch(() => {}); }
    else video.pause();
  }, [visible, ready, src]);
  if (!src) return null;
  return <video ref={videoRef} key={src}
    className={`hero-video ${mobile ? 'hero-video-mobile' : 'hero-video-desktop'}`}
    src={loadedSrc === src ? src : undefined} poster={videoPoster(src, mobile)}
    autoPlay muted loop playsInline preload="none" aria-hidden="true" />;
}
