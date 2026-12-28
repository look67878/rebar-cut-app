// 有些安卓手机从桌面图标打开时，浏览器报的页面高度比屏幕还高，底部按钮会被挤出屏幕。
// 所以高度不能只信 100dvh，还要用屏幕高度封顶。（做法与点数相机相同）
function fitToScreen(el) {
  const apply = () => {
    const v = window.visualViewport, sw = screen.width, sh = screen.height;
    let h = v && v.scale <= 1.01 ? Math.min(innerHeight, v.height || innerHeight) : innerHeight;
    if (matchMedia('(pointer: coarse)').matches && sw && sh) {
      h = Math.min(h, innerWidth > innerHeight && matchMedia('(orientation: landscape)').matches && !document.activeElement?.matches('input, textarea')
        ? Math.min(sw, sh) : Math.max(sw, sh));
    }
    el.style.height = `${Math.floor(h)}px`;
  };
  apply();
  for (const ev of ['resize', 'orientationchange', 'pageshow']) addEventListener(ev, () => { apply(); setTimeout(apply, 300); });
  window.visualViewport?.addEventListener('resize', apply);
}
