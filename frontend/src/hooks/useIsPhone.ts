import { useState, useEffect } from 'react';

const PHONE_SHORT_SIDE_BREAKPOINT = 600;

/**
 * Determines whether the given CSS viewport dimensions represent a phone.
 * Uses the shorter viewport edge (< 600px) so both portrait (e.g. 390x844)
 * and landscape (e.g. 844x390) phones are detected, while iPads (768x1024,
 * 744x1133), Android tablets (800x1280), and desktops remain non-phone.
 */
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
