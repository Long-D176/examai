import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export function ThemeToggle({ signedIn }: { signedIn: boolean }) {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  function apply(theme: string) {
    const root = document.documentElement;
    root.classList.add('theme-changing');
    root.dataset.theme = theme;
    setDark(theme === 'dark');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove('theme-changing')),
    );
  }
  useEffect(() => {
    const observer = new MutationObserver(() =>
      setDark(document.documentElement.dataset.theme === 'dark'),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const systemTheme = () => (media.matches ? 'dark' : 'light');
    const sync = (event: StorageEvent) => {
      if (event.key === 'examai-theme' || event.key === null)
        apply(
          event.newValue === 'dark' || event.newValue === 'light' ? event.newValue : systemTheme(),
        );
    };
    const followSystem = () => {
      try {
        if (localStorage.getItem('examai-theme')) return;
      } catch {
        /* Use system preference. */
      }
      apply(systemTheme());
    };
    window.addEventListener('storage', sync);
    media.addEventListener('change', followSystem);
    return () => {
      observer.disconnect();
      window.removeEventListener('storage', sync);
      media.removeEventListener('change', followSystem);
    };
  }, []);
  function toggle() {
    const next = dark ? 'light' : 'dark';
    apply(next);
    try {
      localStorage.setItem('examai-theme', next);
    } catch {
      /* Theme works without storage. */
    }
  }
  const label = dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  return (
    <button
      type="button"
      className={`theme-toggle ${signedIn ? 'signed-in' : ''}`}
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      {dark ? <Sun size={19} /> : <Moon size={19} />}
    </button>
  );
}
