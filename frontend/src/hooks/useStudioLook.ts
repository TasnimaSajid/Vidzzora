import { useLayoutEffect } from 'react';

/** Switches on the studio look (styles/studio.css) while an app page is open. The landing page never has it. */
export function useStudioLook() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-app', '');
    return () => root.removeAttribute('data-app');
  }, []);
}
