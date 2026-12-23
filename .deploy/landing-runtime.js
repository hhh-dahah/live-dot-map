/* Live Dot Map — Landing Page Runtime (W2: L1g + L1h) */
(function () {
  "use strict";

  var reducedQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var barQuery = window.matchMedia ? window.matchMedia("(max-width: 1399px)") : null;
  var mobileQuery = window.matchMedia ? window.matchMedia("(max-width: 720px)") : null;

  function isReducedMotion() {
    return Boolean(reducedQuery && reducedQuery.matches);
  }

  function isMobileViewport() {
    return mobileQuery ? mobileQuery.matches : window.innerWidth <= 720;
  }

  // 1. Mount hero glass arc background independently of link/layout
  var heroArcHost = document.querySelector("[data-hero-arc]");
  var heroArcHandle = null;
  if (heroArcHost && window.LdmHeroArc && typeof window.LdmHeroArc.mount === "function") {
    try {
      heroArcHandle = window.LdmHeroArc.mount(heroArcHost);
    } catch (_err) {
      // The resting CSS scene stays visible
    }
  }

  // 2. Show single persistent entry only after scrolling past hero
  var heroSection = document.getElementById("top");
  var heroEntry = document.getElementById("hero-entry");
  var topbarShell = document.getElementById("topbar-shell");
  var cornerEntry = document.getElementById("corner-entry");

  function setCornerVisible(visible) {
    if (!cornerEntry) return;
    if (topbarShell) {
      topbarShell.classList.toggle("is-stuck", visible);
    }
    if (visible) {
      cornerEntry.classList.add("is-visible");
      cornerEntry.setAttribute("aria-hidden", "false");
      cornerEntry.setAttribute("tabindex", "0");
    } else {
      cornerEntry.classList.remove("is-visible");
      cornerEntry.setAttribute("aria-hidden", "true");
      cornerEntry.setAttribute("tabindex", "-1");
      if (document.activeElement === cornerEntry && heroEntry) {
        heroEntry.focus({ preventScroll: true });
      }
    }
  }

  function updateEntryVisibility() {
    if (!heroSection || !cornerEntry) return;
    var heroRect = heroSection.getBoundingClientRect();
    var barMode = barQuery ? barQuery.matches : window.innerWidth <= 1399;
    var threshold = barMode && topbarShell ? topbarShell.getBoundingClientRect().height : 0;
    setCornerVisible(heroRect.bottom <= threshold + 2);
  }

  var scrollRaf = 0;
  function scheduleEntryUpdate() {
    if (scrollRaf) return;
    scrollRaf = window.requestAnimationFrame(function () {
      scrollRaf = 0;
      updateEntryVisibility();
    });
  }

  if (heroSection && cornerEntry) {
    window.addEventListener("scroll", scheduleEntryUpdate, { passive: true });
    window.addEventListener("resize", scheduleEntryUpdate, { passive: true });
    updateEntryVisibility();
  }

  // 3. Play brain SVG animation once when figure scrolls into view (uses <picture> so only one variant loads)
  var brainFigure = document.getElementById("brain-figure");
  var brainSourceM = document.getElementById("brain-source-m");
  var brainImg = document.getElementById("brain-img");
  var brainPlayed = false;
  var brainStamp = "";

  function setBrainAsset(useOnce) {
    if (!brainImg) return;
    var mobile = isMobileViewport();
    if (useOnce) {
      if (!brainStamp) brainStamp = "?t=" + Date.now();
      if (mobile) {
        if (brainSourceM && brainSourceM.dataset.once) {
          brainSourceM.srcset = brainSourceM.dataset.once + brainStamp;
        }
      } else if (brainImg.dataset.once) {
        brainImg.src = brainImg.dataset.once + brainStamp;
      }
    } else {
      if (brainSourceM && brainSourceM.dataset.static) {
        brainSourceM.srcset = brainSourceM.dataset.static;
      }
      if (brainImg.dataset.static) {
        brainImg.src = brainImg.dataset.static;
      }
    }
  }

  function playBrainOnce() {
    if (brainPlayed) return;
    if (isReducedMotion()) {
      setBrainAsset(false);
      return;
    }
    brainPlayed = true;
    setBrainAsset(true);
  }

  if (brainFigure) {
    if (isReducedMotion()) {
      setBrainAsset(false);
    } else if (typeof window.IntersectionObserver === "function") {
      var brainObserver = new window.IntersectionObserver(
        function (entries) {
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting && entries[i].intersectionRatio >= 0.25) {
              playBrainOnce();
              brainObserver.disconnect();
              break;
            }
          }
        },
        { threshold: [0.25, 0.5, 1.0] }
      );
      brainObserver.observe(brainFigure);
    } else {
      playBrainOnce();
    }
  }

  // 4. Demo clips (C01–C05): device-matched lazy posters & videos, play in view, pause offscreen
  var clipSlots = Array.prototype.slice.call(document.querySelectorAll("[data-evidence][data-src-d]"));
  var clipRecords = clipSlots.map(function (slot) {
    return {
      slot: slot,
      id: slot.dataset.evidence || "",
      poster: slot.querySelector(".clip-poster"),
      video: slot.querySelector(".clip-video"),
      srcD: slot.dataset.srcD || "",
      srcM: slot.dataset.srcM || "",
      posterD: slot.dataset.posterD || "",
      posterM: slot.dataset.posterM || "",
      posterVariant: "",
      videoVariant: "",
      shouldLoadPoster: false,
      shouldPreloadVideo: false,
      inView: false,
      failed: false
    };
  });

  function currentVariant() {
    return isMobileViewport() ? "m" : "d";
  }

  function ensurePoster(rec) {
    if (!rec.poster || !rec.shouldLoadPoster) return;
    var variant = currentVariant();
    if (rec.posterVariant === variant && rec.poster.getAttribute("src")) return;
    var nextPoster = variant === "m" ? rec.posterM : rec.posterD;
    if (!nextPoster) return;
    rec.posterVariant = variant;
    rec.poster.classList.remove("is-loaded");
    rec.poster.src = nextPoster;
    if (rec.poster.complete && rec.poster.naturalWidth > 0) {
      rec.poster.classList.add("is-loaded");
    }
  }

  function resetVideo(rec) {
    if (!rec.video) return;
    rec.slot.classList.remove("is-ready");
    rec.videoVariant = "";
    try {
      rec.video.pause();
    } catch (_err) {
      // Ignore pause errors
    }
    rec.video.removeAttribute("src");
    rec.video.load();
  }

  function ensureVideo(rec) {
    if (!rec.video || rec.failed || !rec.shouldPreloadVideo || isReducedMotion()) return;
    var variant = currentVariant();
    if (rec.videoVariant === variant && rec.video.getAttribute("src")) return;
    var nextSrc = variant === "m" ? rec.srcM : rec.srcD;
    if (!nextSrc) return;
    rec.videoVariant = variant;
    rec.slot.classList.remove("is-ready");
    rec.video.preload = "auto";
    rec.video.src = nextSrc;
    rec.video.load();
  }

  function syncClipPlayback(rec) {
    if (!rec.video) return;
    if (isReducedMotion() || rec.failed || document.hidden || !rec.inView) {
      try {
        if (!rec.video.paused) rec.video.pause();
      } catch (_err) {
        // Ignore pause errors
      }
      return;
    }
    ensurePoster(rec);
    ensureVideo(rec);
    if (!rec.video.getAttribute("src")) return;
    var playPromise = rec.video.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(function () {
        // Autoplay blocked or aborted; poster stays visible
      });
    }
  }

  clipRecords.forEach(function (rec) {
    if (rec.poster) {
      rec.poster.addEventListener("load", function () {
        rec.poster.classList.add("is-loaded");
      });
      rec.poster.addEventListener("error", function () {
        rec.poster.classList.remove("is-loaded");
      });
    }
    if (rec.video) {
      rec.video.addEventListener("loadeddata", function () {
        if (!rec.failed && !isReducedMotion() && rec.inView) {
          rec.slot.classList.add("is-ready");
        }
      });
      rec.video.addEventListener("playing", function () {
        if (!rec.failed && !isReducedMotion()) {
          rec.slot.classList.add("is-ready");
        }
      });
      rec.video.addEventListener("error", function () {
        rec.failed = true;
        rec.slot.classList.remove("is-ready");
      });
    }
  });

  if (clipRecords.length > 0 && typeof window.IntersectionObserver === "function") {
    var posterObserver = new window.IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (!entries[i].isIntersecting) continue;
          var target = entries[i].target;
          for (var j = 0; j < clipRecords.length; j++) {
            if (clipRecords[j].slot === target) {
              clipRecords[j].shouldLoadPoster = true;
              ensurePoster(clipRecords[j]);
              posterObserver.unobserve(target);
              break;
            }
          }
        }
      },
      { rootMargin: "350px 0px", threshold: 0 }
    );

    var preloadObserver = new window.IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (!entries[i].isIntersecting) continue;
          var target = entries[i].target;
          for (var j = 0; j < clipRecords.length; j++) {
            if (clipRecords[j].slot === target) {
              clipRecords[j].shouldPreloadVideo = true;
              if (!isReducedMotion()) {
                ensureVideo(clipRecords[j]);
              }
              break;
            }
          }
        }
      },
      { rootMargin: "180px 0px", threshold: 0 }
    );

    var playObserver = new window.IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var entry = entries[i];
          var target = entry.target;
          for (var j = 0; j < clipRecords.length; j++) {
            if (clipRecords[j].slot === target) {
              clipRecords[j].inView = entry.isIntersecting && entry.intersectionRatio >= 0.15;
              if (clipRecords[j].inView) {
                clipRecords[j].shouldLoadPoster = true;
                clipRecords[j].shouldPreloadVideo = true;
              }
              syncClipPlayback(clipRecords[j]);
              break;
            }
          }
        }
      },
      { threshold: [0, 0.15, 0.5] }
    );

    clipRecords.forEach(function (rec) {
      posterObserver.observe(rec.slot);
      preloadObserver.observe(rec.slot);
      playObserver.observe(rec.slot);
    });
  } else {
    clipRecords.forEach(function (rec) {
      rec.shouldLoadPoster = true;
      rec.shouldPreloadVideo = !isReducedMotion();
      rec.inView = !isReducedMotion();
      ensurePoster(rec);
      syncClipPlayback(rec);
    });
  }

  document.addEventListener("visibilitychange", function () {
    clipRecords.forEach(syncClipPlayback);
  });

  function handleMediaChange() {
    clipRecords.forEach(function (rec) {
      if (rec.shouldLoadPoster) ensurePoster(rec);
      if (rec.videoVariant && rec.videoVariant !== currentVariant()) {
        rec.failed = false;
        resetVideo(rec);
        if (rec.shouldPreloadVideo) ensureVideo(rec);
      }
      syncClipPlayback(rec);
    });
  }

  if (mobileQuery) {
    if (mobileQuery.addEventListener) {
      mobileQuery.addEventListener("change", handleMediaChange);
    } else if (mobileQuery.addListener) {
      mobileQuery.addListener(handleMediaChange);
    }
  }

  if (reducedQuery) {
    var onMotionPref = function (ev) {
      if (ev.matches) {
        setBrainAsset(false);
        clipRecords.forEach(function (rec) {
          resetVideo(rec);
          ensurePoster(rec);
        });
      } else {
        clipRecords.forEach(syncClipPlayback);
      }
    };
    if (reducedQuery.addEventListener) {
      reducedQuery.addEventListener("change", onMotionPref);
    } else if (reducedQuery.addListener) {
      reducedQuery.addListener(onMotionPref);
    }
  }

  // Clean teardown when page is discarded (preserves bfcache when persisted)
  window.addEventListener("pagehide", function (ev) {
    if (!ev.persisted) {
      clipRecords.forEach(function (rec) {
        if (rec.video) {
          try {
            rec.video.pause();
          } catch (_err) {
            // Ignore pause errors
          }
        }
      });
      if (heroArcHandle && typeof heroArcHandle.destroy === "function") {
        heroArcHandle.destroy();
      }
    }
  });
})();
