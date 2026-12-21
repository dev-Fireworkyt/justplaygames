// Apply the saved Aero theme before first paint (no flash of the wrong theme).
(function () { try { var t = localStorage.getItem('jpg-theme'); if (t) document.documentElement.setAttribute('data-theme', t); } catch (e) {} })();
