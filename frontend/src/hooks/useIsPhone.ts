import { useState, useEffect } from 'react';

const PHONE_SHORT_SIDE_BREAKPOINT = 600;

export function isPhoneViewport(
  width = typeof window !== 'undefined' ? window.innerWidth : 1024,
  height = typeof window !== 'undefined' ? window.innerHeight : 768
): boolean {
  if (width <= 0 || height <= 0) return false;
  return Math.min(width, height) < PHONE_SHORT_SIDE_BREAKPOINT;
}

export function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState<boolean>(() => isPhoneViewport());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      setIsPhone(isPhoneViewport(window.innerWidth, window.innerHeight));
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return isPhone;
}
