interface HeaderConfig {
  theme?: {
    cssVariables?: string;
    mode?: string;
  } | null;
}

export function getThemeCSSVariables(config: HeaderConfig | null): string | null {
  return config?.theme?.cssVariables ?? null;
}

export function getThemeMode(config: HeaderConfig | null): string {
  return config?.theme?.mode ?? "system";
}

export function generateThemeStyle(cssVariables: string | null): string | null {
  if (!cssVariables) return null;
  const parts = cssVariables.split(" [dark] ");
  const lightVars = parts[0];
  const darkVars = parts[1] || parts[0];
  return `:root { ${lightVars} } .dark { ${darkVars} }`;
}

/**
 * The page's first look while the person's look is System: the device's light or dark, followed from then on. The
 * follower is kept as `window.__youeyeThemeFollow`, so the account menu's choice of Light or Dark can stop it
 * (`applyThemeMode`). Only the `dark`/`light` class changes; the page's other classes stay.
 */
export function generateSystemThemeScript(): string {
  return `(function(){try{var d=document.documentElement;var m=window.matchMedia('(prefers-color-scheme:dark)');function u(){d.classList.remove('dark','light');d.classList.add(m.matches?'dark':'light')}u();m.addEventListener('change',u);window.__youeyeThemeFollow={query:m,put:u}}catch(e){}})()`;
}
