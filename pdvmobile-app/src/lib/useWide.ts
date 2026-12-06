import { useEffect, useState } from 'react';
import { WIDE_BREAKPOINT } from '../theme';

export function useWide() {
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_BREAKPOINT);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= WIDE_BREAKPOINT);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return wide;
}
