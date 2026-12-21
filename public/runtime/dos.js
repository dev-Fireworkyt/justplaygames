(function () {
  var J = window.JPG, qs = J.qs;
  if (!J.src) return;
  var cdn = qs.get('cdn') || 'https://v8.js-dos.com/latest/';
  if (!/\/$/.test(cdn)) cdn += '/';
  var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = cdn + 'js-dos.css'; document.head.appendChild(css);
  var load = J.loading('Booting DOS (js-dos)…');
  J.script(cdn + 'js-dos.js').then(function () {
    load.done();
    window.Dos(document.getElementById('dos'), { url: J.src, autoStart: true, kiosk: false, theme: 'light', noCloud: true });
  }).catch(function () { load.done(); J.error('js-dos could not be loaded from ' + cdn); });
})();
