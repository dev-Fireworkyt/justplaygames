/*
 * JustPlayGames in-frame runtime shim.
 * Injected into hosted HTML5 games, proxied web pages and the Flash/ROM/DOS runtime pages.
 * Settings arrive from the player through window.name ("jpg:{...}") before the game boots,
 * and live through postMessage({type:'jpg:settings'}). Every control here is real:
 *   fps        - requestAnimationFrame throttle (0 = uncapped)
 *   counter    - FPS counter overlay
 *   gpu        - 'auto' | 'high' | 'software'  (WebGL context attribute overrides)
 *   scale      - internal render scale (devicePixelRatio multiplier)
 *   pixelated  - image-rendering: pixelated on canvas/img/video
 *   muted      - master mute through a Web Audio gain node + media elements
 *   paused     - freezes rAF delivery and suspends audio
 */
(function () {
  'use strict';
  if (window.__jpgShim) return;
  var S = { fps: 0, counter: false, gpu: 'auto', scale: 1, pixelated: false, muted: false, paused: false };
  try {
    if (typeof window.name === 'string' && window.name.indexOf('jpg:') === 0) {
      var parsed = JSON.parse(window.name.slice(4));
      for (var k in parsed) if (Object.prototype.hasOwnProperty.call(S, k)) S[k] = parsed[k];
    }
  } catch (e) {}
  window.__jpgShim = { settings: S, version: 1 };

  /* ---------- devicePixelRatio / render scale ---------- */
  var realDpr = window.devicePixelRatio || 1;
  function applyScale() {
    var v = realDpr * (Number(S.scale) || 1);
    try { Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: function () { return v; } }); } catch (e) {}
  }
  if (Number(S.scale) !== 1) applyScale();

  /* ---------- requestAnimationFrame throttle ---------- */
  var nativeRAF = window.requestAnimationFrame.bind(window);
  var nativeCAF = window.cancelAnimationFrame.bind(window);
  var queue = new Map(), nextId = 1, last = 0, pumping = false;
  var frames = 0, fpsShown = 0, fpsStamp = performance.now();
  function pump(ts) {
    pumping = false;
    if (!queue.size) return;
    var interval = S.fps > 0 ? 1000 / S.fps : 0;
    if (S.paused || (interval && ts - last < interval - 1)) { schedulePump(); return; }
    last = interval ? (ts - ((ts - last) % interval)) : ts;
    var cbs = Array.from(queue.values()); queue.clear();
    frames++;
    for (var i = 0; i < cbs.length; i++) { try { cbs[i](ts); } catch (err) { setTimeout(function (e) { throw e; }, 0, err); } }
  }
  function schedulePump() { if (!pumping) { pumping = true; nativeRAF(pump); } }
  window.requestAnimationFrame = function (cb) { var id = nextId++; queue.set(id, cb); schedulePump(); return id; };
  window.cancelAnimationFrame = function (id) { queue.delete(id); };
  window.webkitRequestAnimationFrame = window.requestAnimationFrame;

  /* ---------- FPS counter ---------- */
  var box = null;
  function ensureBox() {
    if (box || !document.body) return;
    box = document.createElement('div');
    box.setAttribute('data-jpg-fps', '');
    box.style.cssText = 'position:fixed;left:6px;top:6px;z-index:2147483647;padding:2px 6px;font:bold 11px/14px Segoe UI,Tahoma,sans-serif;' +
      'color:#0b2e04;background:linear-gradient(#c8f7a8 0%,#7ad84a 49%,#46b02a 50%,#6ccf44 100%);border:1px solid #2e8b17;border-radius:3px;' +
      'box-shadow:inset 0 0 0 1px rgba(255,255,255,.6),0 1px 3px rgba(0,0,0,.4);pointer-events:none;text-shadow:0 1px 0 rgba(255,255,255,.5)';
    document.body.appendChild(box);
  }
  function tick() {
    var now = performance.now();
    if (now - fpsStamp >= 1000) {
      fpsShown = Math.round(frames * 1000 / (now - fpsStamp)); frames = 0; fpsStamp = now;
      if (S.counter) { ensureBox(); if (box) { box.style.display = ''; box.textContent = fpsShown + ' FPS' + (S.fps ? ' / cap ' + S.fps : ''); } }
      else if (box) box.style.display = 'none';
      try { parent.postMessage({ type: 'jpg:stats', fps: fpsShown, gl: glInfo }, '*'); } catch (e) {}
    }
    setTimeout(tick, 250);
  }
  setTimeout(tick, 250);

  /* ---------- WebGL / virtual GPU ---------- */
  var glInfo = null;
  var origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    var t = String(type).toLowerCase();
    if (t === 'webgl' || t === 'webgl2' || t === 'experimental-webgl') {
      attrs = Object.assign({}, attrs || {});
      if (S.gpu === 'high') { attrs.powerPreference = 'high-performance'; attrs.antialias = true; attrs.failIfMajorPerformanceCaveat = false; }
      else if (S.gpu === 'software') { attrs.powerPreference = 'low-power'; attrs.antialias = false; attrs.failIfMajorPerformanceCaveat = false; attrs.desynchronized = true; }
      var ctx = origGetContext.call(this, type, attrs);
      if (!ctx && S.gpu === 'software' && t === 'webgl2') ctx = origGetContext.call(this, 'webgl', attrs);
      if (ctx && !glInfo) {
        try { var ext = ctx.getExtension('WEBGL_debug_renderer_info'); glInfo = { type: t, renderer: ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER) }; } catch (e) {}
      }
      return ctx;
    }
    if (t === '2d' && S.gpu === 'software') { attrs = Object.assign({ willReadFrequently: true }, attrs || {}); }
    return origGetContext.call(this, type, attrs);
  };

  /* ---------- pixel rendering ---------- */
  var styleEl = null;
  function applyPixelated() {
    if (!styleEl) { styleEl = document.createElement('style'); (document.head || document.documentElement).appendChild(styleEl); }
    styleEl.textContent = S.pixelated ? 'canvas,img,video,ruffle-player,ruffle-embed{image-rendering:pixelated!important;image-rendering:crisp-edges}' : '';
  }

  /* ---------- audio: master mute + pause ---------- */
  var contexts = [];
  ['AudioContext', 'webkitAudioContext'].forEach(function (name) {
    var Orig = window[name];
    if (!Orig) return;
    function Patched() {
      var ctx = new (Function.prototype.bind.apply(Orig, [null].concat([].slice.call(arguments))))();
      try {
        var gain = ctx.createGain(); gain.connect(ctx.destination);
        Object.defineProperty(ctx, 'destination', { configurable: true, get: function () { return gain; } });
        ctx.__jpgGain = gain; gain.gain.value = S.muted ? 0 : 1;
      } catch (e) {}
      contexts.push(ctx);
      if (S.paused) try { ctx.suspend(); } catch (e) {}
      return ctx;
    }
    Patched.prototype = Orig.prototype;
    try { Object.setPrototypeOf(Patched, Orig); } catch (e) {}
    window[name] = Patched;
  });
  function applyAudio() {
    contexts.forEach(function (c) {
      try { if (c.__jpgGain) c.__jpgGain.gain.value = S.muted ? 0 : 1; if (S.paused) c.suspend(); else c.resume(); } catch (e) {}
    });
    document.querySelectorAll('audio,video').forEach(function (m) {
      m.muted = !!S.muted;
      if (S.paused && !m.paused) { m.__jpgWasPlaying = true; m.pause(); } else if (!S.paused && m.__jpgWasPlaying) { m.__jpgWasPlaying = false; m.play().catch(function () {}); }
    });
    var rp = document.querySelector('ruffle-player, ruffle-embed, ruffle-object');
    if (rp) { try { rp.volume = S.muted ? 0 : 1; if (S.paused) rp.pause(); else rp.play(); } catch (e) {} }
    if (window.EJS_emulator) { try { if (S.paused) window.EJS_emulator.pause(); else window.EJS_emulator.play(); window.EJS_emulator.setVolume(S.muted ? 0 : 1); } catch (e) {} }
  }

  function applyAll() { applyPixelated(); applyAudio(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyAll); else applyAll();
  new MutationObserver(function () { if (S.muted) document.querySelectorAll('audio,video').forEach(function (m) { m.muted = true; }); })
    .observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'jpg:settings' && d.settings) {
      for (var k in d.settings) if (Object.prototype.hasOwnProperty.call(S, k)) S[k] = d.settings[k];
      if (d.settings.scale != null) applyScale();
      applyAll();
      if (!S.counter && box) box.style.display = 'none';
    } else if (d.type === 'pourrahan-game-mute') { S.muted = !!d.muted; applyAudio(); }
    else if (d.type === 'pourrahan-game-pause') { S.paused = !!d.paused; applyAudio(); }
    else if (d.type === 'jpg:ping') { try { e.source.postMessage({ type: 'jpg:pong', settings: S, gl: glInfo }, '*'); } catch (x) {} }
  });
})();
