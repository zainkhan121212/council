// Picks the saved light/dark look before anything is drawn, so the window never flashes the wrong colors.
try { const d = document.documentElement; d.dataset.theme = localStorage.getItem('council-theme') || 'light'; d.dataset.jelly = localStorage.getItem('council-jelly') || 'purple'; } catch (e) {}
