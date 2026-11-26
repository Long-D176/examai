/* global matchMedia, localStorage, document */
      const systemTheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      try { const saved = localStorage.getItem('examai-theme'); document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved : systemTheme; }
      catch { document.documentElement.dataset.theme = systemTheme; }
