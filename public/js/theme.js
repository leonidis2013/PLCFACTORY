'use strict';
/* Light/dark theme: 'auto' follows the operating system. Loaded in <head> so the first paint is right. */
(function () {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const get = () => { try { return localStorage.getItem('plcf.theme') || 'auto'; } catch (e) { return 'auto'; } };
  const apply = () => {
    const pref = get(), t = pref === 'auto' ? (mq.matches ? 'dark' : 'light') : pref;
    document.documentElement.dataset.theme = t;
    document.documentElement.dataset.themePref = pref;
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#111317' : '#f6f7f9';
    window.dispatchEvent(new CustomEvent('plcf-theme', { detail: t }));
  };
  window.PLCF_THEME = {
    get, apply,
    current: () => document.documentElement.dataset.theme,
    cycle() { const order = ['auto', 'light', 'dark'], n = order[(order.indexOf(get()) + 1) % 3]; try { localStorage.setItem('plcf.theme', n); } catch (e) {} apply(); return n; },
  };
  mq.addEventListener ? mq.addEventListener('change', apply) : mq.addListener(apply);
  apply();
})();
/* Device class: html.phone (small screen) and html.touch (finger-first, any size) drive css/mobile.css */
(function () {
  const root = document.documentElement, phone = matchMedia('(max-width:760px), (max-height:500px) and (pointer:coarse)'), touch = matchMedia('(pointer:coarse)');
  const set = () => { root.classList.toggle('phone', phone.matches); root.classList.toggle('touch', touch.matches); window.dispatchEvent(new Event('plcf-device')); };
  phone.addEventListener('change', set); touch.addEventListener('change', set); set();
  // iOS zooms the page when a field under 16px gets focus; this stops that and iOS still allows pinch-zoom. Not set elsewhere: Android would block pinch.
  if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) document.querySelector('meta[name=viewport]').content += ',maximum-scale=1';
})();
