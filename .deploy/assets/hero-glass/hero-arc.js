/* Scroll and pointer motion for the hero background. The resting picture is pure CSS. */
(function () {
  "use strict";

  const unit = value => Math.min(1, Math.max(0, value));
  const smooth = (low, high, value) => {
    const t = unit((value - low) / (high - low));
    return t * t * (3 - 2 * t);
  };

  function mount(host) {
    // The resting CSS scene is also the fallback; do not start motion without WebGL.
    if (!document.createElement("canvas").getContext("webgl")) {
      host.querySelector(".arc-lens")?.getAnimations().forEach(animation => animation.cancel());
      return;
    }

    const hero = host.parentElement;
    const sky = host.querySelector(".arc-sky");
    const lenses = [...host.querySelectorAll(".arc-lens")];
    const glint = host.querySelector(".arc-glint");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const events = new AbortController();
    let raf = 0, last = 0, x = 0, y = 0, targetX = 0, targetY = 0, progress = 0;
    let dirty = false, still = false;

    function reset() {
      for (const node of [host, sky, glint, ...lenses, ...host.querySelectorAll(".arc-face, .arc-rim")]) {
        node.removeAttribute("style");
      }
      dirty = false;
    }

    function paint(offset, height) {
      const target = unit(offset / height);
      // Resting state keeps no inline styles, so window resizing is handled by CSS alone.
      if (!target && !progress && !x && !y) {
        if (dirty) reset();
        return;
      }
      dirty = true;
      const retreat = Math.exp(-8.5 * Math.max(0, progress - .024));
      const split = smooth(.045, .09, progress);
      const flash = smooth(.045, .066, progress) * (1 - smooth(.069, .1, progress));
      const radius = .92 * height;

      // The background holds its place in the window while the hero scrolls past.
      host.style.transform = offset ? `translateY(${Math.min(offset, height)}px)` : "";
      host.style.opacity = String(1 - smooth(.59, .7, progress));
      // Squash toward the top so the sky's white edge stays on the hero's bottom edge: no seam with the next section.
      sky.style.transform = `scaleY(${(1 - target) * (1 - .35 * smooth(.3, .66, progress))})`;
      host.style.setProperty("--x", String(x));
      host.style.setProperty("--pointer", String(Math.abs(x)));

      lenses.forEach((lens, index) => {
        const visible = retreat > .008 && (index === 0 || split > .03);
        lens.style.visibility = visible ? "visible" : "hidden";
        if (!visible) return;
        const shift = (index - .32) * .89 * split * retreat * height - .03 * height * split - .018 * height * x;
        const drop = radius * (retreat - 1) - .08 * height * smooth(.05, .4, progress) + .034 * height * y;
        const turn = Math.cos(split * (16 + 33 * index) * Math.PI / 180);
        lens.style.transform = `translate(${shift}px, ${drop}px) scale(${retreat * turn}, ${retreat})`;
        lens.querySelector(".arc-face").style.opacity = String(split * [.75, .5, .96][index]);
        lens.querySelector(".arc-rim").style.opacity = String(.86 + .14 * Math.max(Math.abs(x), split));
      });
      glint.style.setProperty("--flash", String(flash));
      glint.style.left = `${65 + 1.6 * x}%`;
      glint.style.opacity = String(1 - smooth(.09, .13, progress));
    }

    function frame(now) {
      raf = 0;
      if (reduced.matches || still) {
        x = y = progress = targetX = targetY = 0;
        reset();
        return;
      }
      const dt = last ? Math.min((now - last) / 1000, .08) : 1 / 60;
      last = now;
      const rect = hero.getBoundingClientRect();
      const offset = Math.max(0, -rect.top);
      const height = Math.max(1, rect.height);
      const target = unit(offset / height);
      const follow = 1 - Math.exp(-4.4 * dt);
      x += (targetX - x) * follow;
      y += (targetY - y) * follow;
      progress += (target - progress) * (1 - Math.exp(-14 * dt));
      const settled = Math.abs(targetX - x) + Math.abs(targetY - y) < .002 && Math.abs(target - progress) < .0004;
      if (settled) {
        x = targetX;
        y = targetY;
        progress = target;
      }
      paint(offset, height);
      if (settled) last = 0;
      else schedule();
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function centerPointer() {
      targetX = targetY = 0;
      schedule();
    }

    const listen = (target, type, handler) =>
      target.addEventListener(type, handler, { passive: true, signal: events.signal });
    listen(window, "scroll", schedule);
    listen(window, "resize", schedule);
    listen(reduced, "change", schedule);
    listen(window, "blur", centerPointer);
    listen(document.documentElement, "pointerleave", centerPointer);
    listen(window, "pointermove", event => {
      if (event.pointerType !== "mouse" || hero.getBoundingClientRect().bottom <= 0) return;
      targetX = 2 * unit(event.clientX / innerWidth) - 1;
      targetY = 2 * unit(event.clientY / innerHeight) - 1;
      schedule();
    });
    schedule();

    return {
      seek() {
        still = true;
        schedule();
      },
      destroy() {
        cancelAnimationFrame(raf);
        events.abort();
        reset();
      }
    };
  }

  window.LdmHeroArc = { mount };
})();
