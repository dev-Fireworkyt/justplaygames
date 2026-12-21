// Shared helpers for the runtime pages. Settings come from the shim (window.name) + query string.
window.JPG = (function () {
  var qs = new URLSearchParams(location.search);
  var S = (window.__jpgShim && window.__jpgShim.settings) || {};
  function abs(u) { try { return new URL(u, location.href).href; } catch (e) { return u; } }
  function error(msg) {
    var d = document.createElement('div'); d.className = 'msg';
    d.innerHTML = '<b>&#9888; Could not start the game</b><br>';
    d.appendChild(document.createTextNode(msg));
    document.body.appendChild(d);
  }
  function loading(text) {
    var d = document.createElement('div'); d.className = 'loading'; d.id = 'loading';
    d.innerHTML = '<div></div><div class="bar"><i></i></div>'; d.firstChild.textContent = text || 'Loading…';
    document.body.appendChild(d); return { done: function () { d.remove(); } };
  }
  function script(src) {
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Failed to load ' + src)); }; document.head.appendChild(s); });
  }
  if (!qs.get('src')) setTimeout(function () { error('No game file was given (?src=).'); });
  return { qs: qs, settings: S, src: qs.get('src') ? abs(qs.get('src')) : null, abs: abs, error: error, loading: loading, script: script };
})();
