// applets/bash-run/src/hooks/use-is-dark.ts
//
// Monaco needs an explicit theme name, and the host's theme switcher
// toggles a `dark` class on <html> (see WelcomeScreen.tsx). Observing the
// class keeps the editor in step with a theme change made while the modal
// is open, instead of stranding a black editor in a light UI.

import { useEffect, useState } from "react";

function readIsDark(): boolean {
  if (typeof document === "undefined") return true;
  return document.documentElement.classList.contains("dark");
}

export function useIsDark(): boolean {
  const [isDark, setIsDark] = useState(readIsDark);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const observer = new MutationObserver(() => setIsDark(readIsDark()));
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    setIsDark(readIsDark());
    return () => observer.disconnect();
  }, []);

  return isDark;
}
