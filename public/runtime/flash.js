(function () {
  var J = window.JPG, qs = J.qs, S = J.settings;
  if (!J.src) return;
  var renderer = S.gpu === 'software' ? 'canvas' : S.gpu === 'high' ? 'webgl' : null;
  var local = new URL('../vendor/ruffle/', location.href).href;
  var cdn = qs.get('ruffle_cdn') || 'https://unpkg.com/@ruffle-rs/ruffle';
  var load = J.loading('Starting Flash (Ruffle)…');
  function configure(publicPath) {
    window.RufflePlayer = window.RufflePlayer || {};
    window.RufflePlayer.config = {
      publicPath: publicPath, autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, polyfills: false,
      quality: qs.get('quality') || 'high', letterbox: qs.get('letterbox') === 'off' ? 'off' : 'on',
      contextMenu: qs.get('menu') === 'off' ? 'off' : 'on', backgroundColor: qs.get('bg') || null,
      preferredRenderer: renderer, allowFullscreen: true, scale: 'showAll', logLevel: 'error', showSwfDownload: true,
    };
  }
  function start() {
    try {
      var ruffle = window.RufflePlayer.newest();
      var player = ruffle.createPlayer();
      player.style.width = '100%'; player.style.height = '100%';
      document.getElementById('stage').appendChild(player);
      var p = player.ruffle ? player.ruffle() : player;
      Promise.resolve(p.load({ url: J.src, allowScriptAccess: false })).then(function () {
        load.done();
        if (S.muted) try { p.volume = 0; } catch (e) {}
        window.__ruffle = p;
      }).catch(function (e) { load.done(); J.error(String(e && e.message || e)); });
    } catch (e) { load.done(); J.error(String(e.message || e)); }
  }
  configure(local);
  J.script(local + 'ruffle.js').catch(function () { configure(cdn + '/'); return J.script(cdn + '/ruffle.js'); })
    .then(start).catch(function (e) { load.done(); J.error('Ruffle could not be loaded: ' + e.message); });
  window.addEventListener('message', function (e) {
    var d = e.data; if (!d || d.type !== 'jpg:ruffle' || !window.__ruffle) return;
    try { if (d.action === 'restart') window.__ruffle.reload ? window.__ruffle.reload() : window.__ruffle.load(J.src); } catch (x) {}
  });
})();
