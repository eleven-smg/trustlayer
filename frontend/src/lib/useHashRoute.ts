import { useEffect, useState } from 'react';

export interface HashLocation {
  path: string;
  segments: string[];
}

function readHash(): HashLocation {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  return { path, segments: path.split('/').filter(Boolean) };
}

export function useHashRoute(): HashLocation {
  const [location, setLocation] = useState<HashLocation>(() => readHash());
  useEffect(() => {
    const onChange = () => setLocation(readHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return location;
}

export function navigate(path: string): void {
  const next = path.startsWith('/') ? path : `/${path}`;
  if (window.location.hash === `#${next}`) return;
  window.location.hash = next;
}
