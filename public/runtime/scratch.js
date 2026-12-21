(function () {
  var J = window.JPG, qs = J.qs, S = J.settings;
  if (!J.src) return;
  var embed = qs.get('embed') || 'https://turbowarp.org/embed';
  var f = document.createElement('iframe');
  var params = new URLSearchParams({ project_url: J.src, autoplay: '', addons: 'pause,mute-project,gamepad' });
  if (S.fps && S.fps !== 0 && S.fps <= 30) params.set('fps', '30'); else if (S.fps === 0) params.set('fps', '60');
  if (S.gpu === 'high') params.set('hqpen', '');
  f.src = embed + '?' + params.toString().replace(/=(&|$)/g, '$1');
  f.allow = 'autoplay; fullscreen; gamepad';
  f.allowFullscreen = true;
  document.body.appendChild(f);
})();
