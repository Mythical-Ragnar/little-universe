"use strict";
// effects.js
"use strict";
window.universeFX = (() => {
  const el = (id) => document.getElementById(id),
    music = el("music"),
    voice = el("voice"),
    master = el("sound"),
    score = el("scoreToggle"),
    clip = el("firecrackers");
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const levels = {
    lift: 0.158,
    shell: 0.41,
    report: 0.33,
    roll: 0.35,
    trail: 0.102,
    sparks0: 0.128,
    sparks1: 0.145,
    splash: 0.158,
    ripple: 0.174,
    drop: 0.142,
    bead: 0.105,
    pulse: 0.207,
    bloom0: 0.16,
    bloom1: 0.18,
    bloom2: 0.164,
    slide0: 0.19,
    slide1: 0.177,
    slide2: 0.158,
    seal: 0.224,
    crease: 0.13,
    fold: 0.156,
    warmth: 0.177,
    lapping: 0.114,
    night: 0.032,
  };
  clip.volume = 0.31;
  const waves = ["ripple", "splash"],
    leaves = ["bloom0", "bloom1", "bloom2"],
    prints = ["slide0", "slide1", "slide2"];
  const sources = new Set(),
    cache = new Map(),
    pending = new Map(),
    history = {},
    last = {};
  const beds = {
    lapping: [1, 0.76, 0.55, 0.47, 0.43, 0.96],
    night: [0.78, 0.87, 1.3, 0.65, 0.52, 0.62],
  };
  let monitor,
    samples,
    metering = false;
  let enabled = false,
    withMusic = true,
    scene = 0,
    quiet = false,
    ctx,
    bus,
    scoreGain,
    voiceSource,
    analyser,
    values,
    decoder;
  const audible = () => enabled && !document.hidden && voice.paused;
  const path = (n) => "foley/" + n + ".mp3";
  const vary = () => 0.965 + Math.random() * 0.07;
  function fetchClip(n) {
    if (cache.has(n)) return Promise.resolve(cache.get(n));
    if (pending.has(n)) return pending.get(n);
    const loader = (async () => {
      try {
        const res = await fetch(path(n));
        if (!res.ok) throw new Error("Audio unavailable");
        const bytes = await res.arrayBuffer();
        const target = ctx || decoder;
        if (!target) return;
        const buffer = await target.decodeAudioData(bytes);
        cache.set(n, buffer);
        if (beds[n] && ctx) ambient();
        return buffer;
      } catch {
        return null;
      } finally {
        pending.delete(n);
        if (beds[n] && ctx && !cache.has(n) && audible() && ![...sources].some((e) => e.n === n))
          fallback(n, "bed", levels[n] * beds[n][scene], 0, 1);
      }
    })();
    pending.set(n, loader);
    return loader;
  }
  // Decode short, time-critical sounds ahead of the first tap, without starting playback.
  function warm() {
    if (ctx || !AudioCtx || navigator.connection?.saveData) return;
    try {
      decoder = new OfflineAudioContext(1, 1, 32000);
      for (const key of ["lift", "shell", "ripple", "drop", "bloom0", "slide0", "seal", "warmth"])
        fetchClip(key);
    } catch {}
  }
  if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 1400 });
  else window.addEventListener("load", warm, { once: true });
  function prepare() {
    if (!AudioCtx) return;
    try {
      if (!ctx) {
        ctx = new AudioCtx({ latencyHint: "interactive" });
        bus = ctx.createDynamicsCompressor();
        bus.threshold.value = -13;
        bus.knee.value = 9;
        bus.ratio.value = 3.5;
        bus.attack.value = 0.003;
        bus.release.value = 0.22;
        bus.connect(ctx.destination);
        // Meter the actual mix so the waveform also works during music-free listening.
        monitor = ctx.createAnalyser();
        monitor.fftSize = 1024;
        samples = new Float32Array(monitor.fftSize);
        bus.connect(monitor);
        if (ctx.createMediaElementSource) {
          try {
            const g = ctx.createGain();
            g.gain.value = 0.1;
            g.connect(bus);
            ctx.createMediaElementSource(music).connect(g);
            scoreGain = g;
            music.volume = 1;
          } catch {}
        }
      }
      if (ctx.state !== "running") ctx.resume().catch(() => {});
      for (const key of Object.keys(levels)) fetchClip(key);
    } catch {}
  }
  function fade(param, to, sec = 0.09) {
    const t = ctx.currentTime;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else {
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
    }
    param.setTargetAtTime(to, t, sec);
  }
  function stop(kind) {
    if (!kind || kind === "fire") {
      clip.pause();
      if (clip.currentTime) clip.currentTime = 0;
    }
    for (const entry of sources) {
      if (kind && entry.channel !== kind) continue;
      sources.delete(entry);
      if (entry.native) {
        clearTimeout(entry.timer);
        entry.native.pause();
      } else {
        try {
          fade(entry.g.gain, 0, 0.008);
          entry.source.stop(ctx.currentTime + 0.035);
        } catch {}
      }
    }
  }
  function fallback(n, channel, gain, delay, rate) {
    const a = new Audio(path(n));
    a.volume = Math.min(1, gain);
    a.playbackRate = rate;
    a.loop = channel === "bed";
    const entry = { n, channel, native: a };
    const done = () => sources.delete(entry);
    a.onended = done;
    a.onerror = done;
    sources.add(entry);
    const start = () => {
      if (audible() && sources.has(entry)) a.play().catch(done);
      else done();
    };
    if (delay) entry.timer = setTimeout(start, 1000 * delay);
    else start();
    return true;
  }
  function emit(n, channel = "touch", pan = 0, rate = 1, factor = 1, delay = 0) {
    if (!audible() || !levels[n]) return false;
    const level = levels[n] * factor;
    const buffer = cache.get(n);
    if (!buffer || !ctx || !bus || ctx.state === "closed") {
      if (ctx) fetchClip(n);
      return fallback(n, channel, level, delay, rate);
    }
    try {
      const source = ctx.createBufferSource(),
        g = ctx.createGain(),
        p = ctx.createStereoPanner?.();
      const entry = { n, source, g, channel };
      source.buffer = buffer;
      source.loop = channel === "bed";
      source.playbackRate.value = rate;
      g.gain.value = source.loop ? 0 : level;
      if (p) {
        p.pan.value = Math.max(-0.47, Math.min(0.47, pan));
        source.connect(p).connect(g);
      } else source.connect(g);
      g.connect(bus);
      source.onended = () => {
        sources.delete(entry);
        source.disconnect();
        p?.disconnect();
        g.disconnect();
      };
      source.start(ctx.currentTime + delay);
      sources.add(entry);
      return true;
    } catch {
      return fallback(n, channel, level, delay, rate);
    }
  }
  function ambient() {
    if (!audible()) return;
    for (const [n, weights] of Object.entries(beds)) {
      const factor = weights[scene] * (quiet ? 0.42 : 1);
      if (![...sources].some((e) => e.n === n)) {
        if (ctx && !cache.has(n) && pending.has(n)) continue;
        emit(n, "bed", n === "lapping" ? -0.12 : 0.14, 1, factor);
      }
      for (const e of sources)
        if (e.n === n) {
          if (e.native) e.native.volume = levels[n] * factor;
          else fade(e.g.gain, levels[n] * factor, 0.32);
        }
    }
  }
  function musicLevel() {
    const target = quiet ? 0.061 : scene === 4 ? 0.101 : 0.144;
    if (scoreGain) fade(scoreGain.gain, target, 0.18);
    else music.volume = target;
  }
  function updateUI() {
    master.setAttribute("aria-pressed", String(enabled));
    master.setAttribute("aria-label", enabled ? "Turn sound off" : "Turn sound on");
    el("soundText").textContent = enabled ? "Sound on" : "Sound off";
    score.hidden = !enabled;
    score.setAttribute("aria-pressed", String(withMusic));
    score.title = withMusic ? "Turn music off, keep nature sounds" : "Turn music on";
    score.setAttribute("aria-label", score.title);
  }
  function levelTick() {
    if (!audible() || !monitor || !window.gsap) {
      if (metering) window.gsap?.ticker.remove(levelTick);
      metering = false;
      master.classList.remove("metering");
      return;
    }
    if (gsap.ticker.frame % 3) return;
    monitor.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    master.style.setProperty("--audio", Math.min(1, Math.sqrt(peak) * 3.4).toFixed(3));
    master.classList.toggle("metering", true);
  }
  function refresh() {
    if (!audible()) {
      music.pause();
      stop();
      return;
    }
    prepare();
    if (monitor && window.gsap && !metering) {
      metering = true;
      gsap.ticker.add(levelTick);
    }
    musicLevel();
    if (withMusic) {
      if (music.paused)
        music.play().catch(() => {
          if (audible() && withMusic && music.paused) {
            withMusic = false;
            updateUI();
          }
        });
    } else music.pause();
    ambient();
  }
  master.addEventListener("click", () => {
    enabled = !enabled;
    if (!voice.paused) voice.pause();
    updateUI();
    refresh();
    if (enabled) play("water", 0, 0.9);
  });
  score.addEventListener("click", () => {
    withMusic = !withMusic;
    updateUI();
    refresh();
  });
  function mix(i = scene, q = quiet) {
    if (scene !== i) stop("touch");
    scene = i;
    quiet = q;
    if (audible()) {
      ambient();
      musicLevel();
    }
  }
  function choose(k, names) {
    const opts = names.filter((n) => n !== history[k] && cache.has(n));
    return (history[k] =
      opts[Math.floor(Math.random() * opts.length)] || names.find((n) => cache.has(n)) || names[0]);
  }
  function play(kind, i = 0, speed = 1) {
    if (!audible()) return false;
    if (ctx && ctx.state !== "running") prepare();
    const now = performance.now();
    if (now - last[kind] < 65) return false;
    last[kind] = now;
    if (scoreGain) {
      fade(scoreGain.gain, quiet ? 0.05 : 0.067, 0.025);
      scoreGain.gain.setTargetAtTime(
        quiet ? 0.061 : scene === 4 ? 0.101 : 0.144,
        ctx.currentTime + (kind === "letter" ? 2.1 : 0.34),
        0.21,
      );
    }
    const touch = (n, pan = 0, gain = 1, delay = 0, rate = vary()) =>
      emit(n, "touch", pan, rate, gain, delay);
    switch (kind) {
      case "star":
        return touch(
          i % 2 ? "bead" : "drop",
          (i - 2) * 0.17,
          1,
          0,
          [0.94, 0.91, 1.03, 1.08, 1.12][i] || 1,
        );
      case "secret":
        return touch("ripple", -0.14, 0.85);
      case "moon":
        return touch("drop", -0.25, 0.74, 0, 0.93 + i * 0.05);
      case "water":
        return touch(choose(kind, waves), i, speed);
      case "heart":
        return touch("pulse", 0, 1, 0, 0.95 + 0.03 * i);
      case "flower":
        return touch(choose(kind, leaves), (i - 1) * 0.3);
      case "photo":
        return touch(
          choose(kind, prints),
          i * 0.28,
          1,
          0,
          Math.min(1.16, Math.max(0.91, speed * vary())),
        );
      case "wish":
        return touch("warmth", 0.1, 1, 0, 0.95);
      case "letter":
        touch("crease", -0.13, 0.92, 0.44);
        touch("slide1", 0.1, 0.76, 1.08);
        touch("fold", 0, 1, 1.64);
        return touch("seal");
      case "note":
        return touch("fold", 0, 0.88);
      case "invitation":
        return touch("crease", 0, 0.9);
      case "lantern":
        return touch("slide1", 0, 0.66);
    }
    return false;
  }
  function rocket(x, burst, shape, volume = 1) {
    if (!audible()) return false;
    if (ctx && ctx.state !== "running") prepare();
    const pan = (x - 0.5) * 0.96;
    if (!burst)
      return emit(
        shape === "peony" ? "lift" : choose("rise", ["lift", "trail"]),
        "fire",
        pan,
        vary(),
        volume,
      );
    const falling = ["willow", "fall", "glitter", "palm"].includes(shape);
    const n = shape === "heart" ? "shell" : choose("burst", ["report", "shell", "roll"]);
    const hit = emit(n, "fire", pan, vary(), volume);
    if (falling || shape === "heart" || shape === "chrysanthemum")
      emit(
        choose("sparks", ["sparks0", "sparks1"]),
        "fire",
        pan * 0.8,
        vary(),
        volume * (falling ? 1 : 0.58),
        0.129,
      );
    return hit;
  }
  function listen() {
    prepare();
    stop();
    music.pause();
    if (!ctx?.createMediaElementSource || voiceSource) return;
    try {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      values = new Uint8Array(analyser.frequencyBinCount);
      voiceSource = ctx.createMediaElementSource(voice);
      voiceSource.connect(ctx.destination);
      voiceSource.connect(analyser);
    } catch {
      analyser = null;
    }
  }
  function amplitude() {
    if (!analyser || voice.paused) return 0;
    analyser.getByteFrequencyData(values);
    return values.reduce((a, b) => a + b, 0) / values.length / 255;
  }
  voice.addEventListener("play", refresh);
  voice.addEventListener("pause", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pagehide", () => {
    stop();
    music.pause();
  });
  window.addEventListener("pageshow", refresh);
  updateUI();
  return { prepare, stop, play, rocket, mix, listen, amplitude, refresh, audible };
})();

;
// surprises.js
"use strict";

// Load the voice greeting after the countdown or in rehearsal.
const voiceFile = "midnight-wish.mp3";
let secretCard,
  holdTimer,
  moonTimer,
  flightTimer,
  nameTimer,
  heartMove,
  voiceResume = false;
let taps = 0,
  catches = 0;

function plantFlower([label, light, shade, message], index) {
  const b = document.createElement("button");
  b.className = "flower";
  b.style.setProperty("--tint", light);
  b.style.setProperty("--shade", shade);
  b.setAttribute("aria-pressed", "false");
  const petals = Array.from(
    { length: 16 },
    (_, i) =>
      '<i class="ray ' +
      (i > 7 ? "inside" : "") +
      '" style="transform:rotate(' +
      (i * 45 + (i > 7 ? 22.5 : 0)) +
      'deg)"><i class="petal"></i></i>',
  ).join("");
  b.innerHTML = `<span class="stalk" aria-hidden="true">
    <svg viewBox="0 0 160 245" preserveAspectRatio="none">
      <defs><linearGradient id="leaf${index}" x2="1" y2="1"><stop stop-color="#b8d4b1"/><stop offset=".55" stop-color="#51847f"/><stop offset="1" stop-color="#203f5c"/></linearGradient></defs>
      <g fill="url(#leaf${index})" stroke="#c8d5ac" stroke-width=".8">
      <path d="M80 245Q64 190 80 65" fill="none" stroke-width="2"/>
      <path d="M74 213Q20 203 16 158Q67 168 74 213ZM73 182Q84 129 142 131Q132 177 73 182Z"/>
      <path fill="none" d="M74 213Q52 182 26 169M73 182Q96 151 131 137"/></g></svg>
      <span class="bud"><span class="corolla">${petals}<i class="pollen"></i></span></span>
    </span><span>${label}</span>`;
  $(".garden").append(b);
  const head = $(".corolla", b);
  b.onclick = () => {
    window.universeFX?.play("flower", index);
    b.setAttribute("aria-pressed", "true");
    copyInto(
      $("#wish"),
      ["An unplanned adventure", "A story worth repeating", "A chance worth taking"][index],
      message,
    );
    if (motion.matches) return;
    gsap.fromTo(
      head,
      { rotation: -14, scale: 0.8 },
      { rotation: 0, scale: 1, duration: 1, ease: spring, overwrite: true },
    );
    gsap.fromTo(
      all(".petal", b),
      { rotationX: 70, scaleX: 0.62 },
      {
        rotationX: (i) => (i > 7 ? 28 : 4),
        scaleX: 1,
        duration: 0.74,
        stagger: 0.043,
        ease: spring,
        overwrite: true,
      },
    );
    glints(head);
    window.cine?.bloom(head);
    for (let i = 0; i < (lightMode ? 1 : 2); i++) {
      const wing = document.createElement("span");
      wing.className = "butterfly";
      wing.setAttribute("aria-hidden", "true");
      wing.innerHTML = "<i></i><i></i>";
      head.append(wing);
      const dir = index === 2 ? -1 : index === 0 ? 1 : i ? -1 : 1;
      gsap
        .timeline({ delay: 0.24 + i * 0.31, onComplete: () => wing.remove() })
        .fromTo(wing, { opacity: 0, scale: 0.15 }, { scale: 1, opacity: 1, duration: 0.36 })
        .to(
          wing,
          {
            x: dir * (i ? 22 : 49),
            y: -58,
            rotation: dir * 20,
            duration: 0.85,
            ease: "sine.inOut",
          },
          0,
        )
        .to(wing, {
          x: dir * (i ? 78 : 20),
          y: -98,
          rotation: -dir * 12,
          duration: 0.74,
          ease: "sine.inOut",
        })
        .to(wing, {
          x: dir * 94,
          y: -171,
          opacity: 0,
          scale: 0.42,
          duration: 0.95,
          ease: "sine.in",
        });
    }
  };
}

function prepareCard(card) {
  secretCard = card;
  card.classList.add("special-card");
  const back = document.createElement("div");
  back.className = "hand";
  back.innerHTML =
    "<span>Caught you looking.</span><span>Now you know how difficult it is for me to stop. ;)</span>";
  const plane = document.createElement("div"),
    front = document.createElement("div");
  plane.className = "flip-plane";
  front.className = "photo-front";
  front.append($("img", card));
  plane.append(front, back);
  card.append(plane);
  card.oncontextmenu = (e) => e.preventDefault();
}
function cancelHold() {
  clearTimeout(holdTimer);
  deck.classList.remove("holding");
}
function flipPhoto(back, audible = true) {
  if (audible) window.universeFX?.play("photo");
  const hint = $("#flipHint");
  secretCard.classList.toggle("turned", back);
  $(".hand", secretCard).setAttribute("aria-hidden", String(!back));
  $("img", secretCard).setAttribute("aria-hidden", String(back));
  hint.setAttribute("aria-pressed", String(back));
  hint.textContent = back ? "Turn the photo back" : "Hold the photo for 2 seconds";
}
function resetCard() {
  cancelHold();
  flipPhoto(false, false);
}
function beginHold() {
  deck.classList.add("holding");
  holdTimer = setTimeout(() => {
    cancelHold();
    flipPhoto(!secretCard.classList.contains("turned"));
  }, 2000);
}

function playHeart() {
  catches = 0;
  $("#reward").hidden = true;
  $("#chase").hidden = false;
  $("#game").setAttribute("aria-labelledby", "gameTitle");
  $("#score").textContent = "Tap it three times for a surprise.";
  if (!$("#game").open) $("#game").showModal();
  const heart = $("#heart");
  heart.focus({ preventScroll: true });
  if (heartMove) heartMove.kill();
  gsap.set(heart, { x: 0, y: 0, scale: 1 });
  if (motion.matches) return;
  const area = $(".playfield"),
    w = (area.clientWidth - 76) / 2,
    h = (area.clientHeight - 76) / 2;
  heartMove = gsap.timeline({
    repeat: -1,
    yoyo: true,
    defaults: { duration: 1.55, ease: "sine.inOut" },
  });
  for (const [x, y] of [
    [-0.85, -0.76],
    [0.92, 0.04],
    [-0.32, 0.92],
    [-1, 0.06],
    [0.7, -0.91],
  ])
    heartMove.to(heart, { x: w * x, y: h * y });
}

// A WebView may resize the entire page or only the area above the keyboard.
function followWishViewport(dialog) {
  const viewport = window.visualViewport;
  const fit = () => {
    if (!dialog.open) return;
    const top = Math.max(0, Math.round(viewport?.offsetTop || 0));
    const height = Math.floor(Math.min(window.innerHeight - top, viewport?.height || window.innerHeight));
    if (height <= 0) return;
    dialog.style.setProperty("--wish-top", top + "px");
    dialog.style.setProperty("--wish-height", height + "px");
    dialog.classList.toggle("compact", height < 560);
    dialog.classList.toggle("short", height < 318);
  };
  fit();
  window.addEventListener("resize", fit);
  viewport?.addEventListener("resize", fit);
  viewport?.addEventListener("scroll", fit);
  dialog.addEventListener("close", () => {
    window.removeEventListener("resize", fit);
    viewport?.removeEventListener("resize", fit);
    viewport?.removeEventListener("scroll", fit);
    dialog.scrollTop = 0;
  }, { once: true });
}

function resetWish() {
  clearTimeout(flightTimer);
  const entry = $("#wishEntry");
  entry.reset();
  entry.hidden = false;
  $("#released").hidden = true;
  $("#wishTitle").innerHTML = "A wish <em>of your own</em>";
  gsap.killTweensOf(".lantern");
  gsap.set(".lantern", { clearProps: "transform,opacity" });
}
function releaseWish(event) {
  event.preventDefault();
  const box = $("#wishEntry textarea");
  if (!box.value.trim()) {
    box.value = "";
    box.reportValidity();
    return;
  }
  window.universeFX?.play("wish");
  box.blur();
  box.value = "";
  $("#wishEntry").hidden = true;
  $("#wishTitle").textContent = "Off it goes…";
  const done = () => {
    $("#wishTitle").textContent = "Wish released";
    window.cine?.release();
    $("#released").hidden = false;
    $("#wishAgain").focus({ preventScroll: true });
  };
  if (motion.matches) return done();
  gsap.to(".lantern", {
    y: -140,
    rotation: 13,
    x: 40,
    scale: 0.12,
    opacity: 0,
    duration: 2.25,
    ease: "power1.in",
  });
  flightTimer = setTimeout(done, 2150);
}

function drawLetters() {
  // Hand-plotted constellation strokes, in a single scalable coordinate system.
  const strokes = [
    [
      [78, 27],
      [55, 15],
      [26, 21],
      [14, 42],
      [30, 56],
      [64, 67],
      [78, 82],
      [69, 102],
      [40, 110],
      [12, 97],
    ],
    [
      [102, 108],
      [121, 61],
      [140, 15],
      [159, 61],
      [178, 108],
    ],
    [
      [117, 72],
      [163, 72],
    ],
    [
      [207, 16],
      [207, 62],
      [207, 108],
    ],
    [
      [269, 16],
      [207, 68],
      [272, 108],
    ],
    [
      [304, 16],
      [304, 62],
      [304, 108],
    ],
    [
      [304, 62],
      [334, 62],
      [366, 62],
    ],
    [
      [366, 16],
      [366, 62],
      [366, 108],
    ],
    [
      [399, 16],
      [430, 16],
      [461, 16],
    ],
    [
      [430, 16],
      [430, 63],
      [430, 108],
    ],
    [
      [399, 108],
      [430, 108],
      [461, 108],
    ],
  ];
  const sky = $("#written svg");
  const lines = [],
    dots = [];
  strokes.forEach((list, i) => {
    lines.push(
      `<polyline points="${list.join(" ")}" pathLength="1" style="--wait:${i * 0.115}s"/>`,
    );
    list.forEach(([x, y], k) => {
      const r = k % 3 === 0 ? 0.82 : 0.46;
      dots.push(
        `<g transform="translate(${x} ${y}) scale(${r})"><use href="#spark" style="--wait:${i * 0.115 + k * 0.057}s"/><circle r="3"/></g>`,
      );
    });
  });
  sky.innerHTML = lines.join("") + dots.join("");
}
function resetName() {
  clearTimeout(nameTimer);
  $("#midnight").classList.remove("spelled");
  $("#written").setAttribute("aria-hidden", "true");
  $("#greeting").removeAttribute("aria-hidden");
}
function revealName(n, delay) {
  resetName();
  nameTimer = setTimeout(
    () => {
      if (active !== 5 || document.hidden || !unlocked()) return;
      $("#midnight").classList.add("spelled");
      $("#greeting").setAttribute("aria-hidden", "true");
      $("#written").removeAttribute("aria-hidden");
    },
    motion.matches ? 0 : (delay ?? (n - 1) * 295 + 1150),
  );
}
function stopVoice(resume = true) {
  const voice = $("#voice");
  voice.pause();
  if (voice.currentTime) voice.currentTime = 0;
  $("#hear").setAttribute("aria-pressed", "false");
  $("#hear").textContent = "Listen to my wish";
  if (resume && !document.hidden) {
    if (window.universeFX) window.universeFX.refresh();
    else if (voiceResume) music.play().catch(() => {});
  }
  voiceResume = false;
}
function leaveChapter(previous) {
  if (previous === 3) resetCard();
  if (previous === 5) {
    resetName();
    stopVoice();
  }
}
function initSurprises() {
  drawLetters();
  $("#flipHint").onclick = () => flipPhoto(!secretCard.classList.contains("turned"));
  deck.oncontextmenu = (e) => {
    if (deck.classList.contains("favorite")) e.preventDefault();
  };
  $("#moonKey").onclick = () => {
    const key = $("#moonKey");
    clearTimeout(moonTimer);
    taps++;
    window.universeFX?.play(taps === 3 ? "secret" : "moon", taps);
    key.dataset.taps = taps;
    if (!motion.matches) glints(key);
    if (taps === 3) {
      taps = 0;
      key.dataset.taps = 0;
      $("#secret").showModal();
    } else
      moonTimer = setTimeout(() => {
        taps = 0;
        key.dataset.taps = 0;
      }, 4000);
  };
  $("#playHeart").onclick = $("#again").onclick = playHeart;
  $("#game").onclose = () => heartMove?.kill();
  $("#heart").onclick = () => {
    window.universeFX?.play("heart", catches + 1);
    if (++catches < 3) {
      $("#score").textContent = catches === 1 ? "One down. Two to go." : "Almost yours. One more!";
      if (!motion.matches)
        gsap.fromTo(
          "#heart svg",
          { scale: 0.66 },
          { scale: 1, duration: 0.45, ease: spring, overwrite: true },
        );
      return;
    }
    heartMove?.kill();
    $("#chase").hidden = true;
    $("#reward").hidden = false;
    $("#reward h2").id = "prize";
    $("#game").setAttribute("aria-labelledby", "prize");
    $("#reward h2").focus({ preventScroll: true });
  };
  $("#makeWish").onclick = () => {
    window.universeFX?.play("lantern");
    const dialog = $("#skyWish");
    dialog.showModal();
    followWishViewport(dialog);
  };
  $("#wishEntry").onsubmit = releaseWish;
  $("#wishAgain").onclick = () => {
    resetWish();
    $("#wishEntry textarea").focus({ preventScroll: true });
  };
  $("#skyWish").onclose = resetWish;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    resetCard();
    stopVoice(false);
    for (const d of all(".nightbox[open]")) d.close();
  });

  $("#hear").onclick = async () => {
    if (!voiceFile || !unlocked()) return;
    if (!$("#voice").paused) return stopVoice();
    window.film?.clear();
    window.universeFX?.listen();
    stopFirecrackers();
    voiceResume = !music.paused;
    music.pause();
    $("#hear").textContent = "Stop my wish";
    $("#hear").setAttribute("aria-pressed", "true");
    try {
      await $("#voice").play();
    } catch {
      stopVoice();
      window.universeFX?.refresh();
      $("#hear").textContent = "Try my wish again";
    }
  };
  $("#voice").onended = () => stopVoice();
  $("#voice").addEventListener("pause", () => {
    if ($("#voice").paused && $("#hear").getAttribute("aria-pressed") === "true") stopVoice();
  });
  music.addEventListener("play", () => {
    if (!$("#voice").paused) stopVoice(false);
  });
}

;
// lake.js
"use strict";
window.makeLake = function (canvas) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    alpha: true,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const program = gl.createProgram();
  function stage(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  stage(
    gl.VERTEX_SHADER,
    `#version 300 es
out vec2 uv;
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 uv=vec2(p.x,1.-p.y); gl_Position=vec4(p*2.-1.,0.,1.);
}`,
  );
  stage(
    gl.FRAGMENT_SHADER,
    `#version 300 es
precision highp float;
in vec2 uv;out vec4 pixel;
uniform float t,aspect,lunar;
uniform sampler2D mirror;
uniform vec3 taps[3];
float hash(vec2 v){
 vec3 p=fract(vec3(v.xyx)*vec3(.1031,.11369,.13787));
 p+=dot(p,p.yzx+19.19);return fract((p.x+p.y)*p.z);
}
float noise(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
}
void main(){
 float y=uv.y, d=1./(.45+y);
 vec2 p=vec2((uv.x-.5)*aspect*5.,-105.)*d;
 float w=noise(p+vec2(t*.24,t*1.22))*.58+noise(p*vec2(2.3,1.9)-vec2(t*.28,t*1.8))*.29+noise(p*4.+t)*.13;
 float swell=sin(p.y*.28+1.3*t+sin(p.x*.39))*0.12;
 vec2 bend=vec2((w-.5)*.036,(w-.5+swell)*.14)*(.3+y);
 float rings=0.;
 for(int i=0;i<3;i++){
 vec3 a=taps[i];if(a.z<0.||a.z>2.35)continue;
 vec2 delta=(uv-a.xy)*vec2(aspect,2.9);
 float r=length(delta),wave=r-.78*a.z;
 float b=sin(wave*49.)*exp(-wave*wave*20.)*exp(-1.85*a.z);
 bend+=b*.043*delta/(.001+r);rings+=max(0.,b);
 }
 vec3 reflected=texture(mirror,uv+bend).rgb;
 float ribbon=exp(-abs(uv.x-lunar+bend.x*3.)*23.);
 float gloss=smoothstep(.48,.88,w+swell*.6)*ribbon*(1.-.55*y);
 vec3 light=vec3(1.,.77,.54)*gloss*.75+vec3(.98,.76,.61)*rings*.22;
 float edge=smoothstep(0.,.035,y)*(1.-.65*smoothstep(.78,1.,y));
 vec3 c=(reflected*.93+light+vec3(.04,.04,.09)*w);
 pixel=vec4(c*edge,.28*edge);
}`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const u = Object.fromEntries(
    ["t", "aspect", "lunar", "taps[0]"].map((k) => [k, gl.getUniformLocation(program, k)]),
  );
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const opt of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, opt, gl.CLAMP_TO_EDGE);
  for (const opt of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, opt, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const waves = new Float32Array(9);
  return (time, src, taps, x, scale) => {
    if (gl.isContextLost()) return false;
    const w = Math.round(src.width * scale),
      h = Math.round(src.height * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    for (let j = 0; j < 3; j++) {
      const a = taps[j];
      waves[3 * j] = a?.x || 0;
      waves[3 * j + 1] = a?.y || 0;
      waves[3 * j + 2] = a ? time - a.start : -1;
    }
    gl.uniform3fv(u["taps[0]"], waves);
    gl.uniform1f(u.t, time % 3000);
    gl.uniform1f(u.aspect, w / h);
    gl.uniform1f(u.lunar, x);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };
};

;
// finale.js
"use strict";
window.createFinale = (canvas) => {
  const c = context(canvas),
    bursts = [],
    particles = [],
    plumes = [],
    rising = [],
    gather = [];
  let start = 0,
    running = false,
    sounded = false,
    previous = 0,
    now = 0,
    full = false,
    converged = false;
  const names = [
    "peony",
    "ring",
    "palm",
    "chrysanthemum",
    "saturn",
    "willow",
    "glitter",
    "heart",
    "fall",
  ];
  // Time, horizontal position, height, pattern and colour.
  const score = [
    [0, 0.52, 0.21, 0, 0],
    [2.03, 0.27, 0.3, 3, 4],
    [3.21, 0.74, 0.19, 1, 1],
    [4.67, 0.23, 0.21, 2, 0],
    [5.06, 0.78, 0.32, 4, 3],
    [6.35, 0.48, 0.23, 3, 2],
    [7.54, 0.32, 0.22, 5, 0],
    [8.33, 0.72, 0.24, 5, 0],
    [9.46, 0.51, 0.16, 8, 0],
    [11.6, 0.5, 0.245, 7, 1],
    [13.97, 0.18, 0.35, 6, 4],
    [14.32, 0.81, 0.31, 6, 3],
    [15.26, 0.37, 0.2, 4, 2],
    [15.95, 0.63, 0.2, 3, 0],
    [16.72, 0.2, 0.31, 8, 0],
    [17.18, 0.81, 0.24, 8, 1],
    [17.64, 0.51, 0.22, 0, 0],
    [18.12, 0.49, 0.205, 5, 0],
  ];
  const short = [
    [0, 0.29, 0.26, 0, 0],
    [0.78, 0.7, 0.24, 4, 3],
    [1.9, 0.46, 0.2, 7, 1],
    [3.23, 0.55, 0.19, 5, 0],
  ];
  const fades = palette.map((color) => {
    const a = document.createElement("canvas");
    a.width = a.height = 128;
    const ctx = a.getContext("2d"),
      g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, color + "97");
    g.addColorStop(0.52, color + "40");
    g.addColorStop(1, color + "00");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    // Puff texture is baked once and subsequently moved in the wind.
    ctx.globalCompositeOperation = "source-atop";
    for (let j = 0; j < 75; j++) {
      const k = random(0, 128),
        l = random(0, 128),
        r = random(4, 26),
        p = ctx.createRadialGradient(k, l, 0, k, l, r);
      p.addColorStop(0, j % 2 ? "#ffffff80" : "#180d4477");
      p.addColorStop(1, "transparent");
      ctx.fillStyle = p;
      ctx.fillRect(k - r, l - r, r * 2, r * 2);
    }
    return a;
  });
  function clear() {
    if (!running) return;
    running = false;
    for (const a of [bursts, particles, plumes, rising, gather]) a.length = 0;
    c?.clearRect(0, 0, W, H);
    window.universeFX?.stop("fire");
    window.universeFX?.mix(active, false);
    document.body.classList.remove("showtime");
  }
  function voiceSilent() {
    return $("#voice").paused && !document.hidden;
  }
  function launch(a) {
    const [, x, y, shape, color] = a;
    const r = {
      x: x * W,
      y: y * H,
      x0: (0.5 + (x - 0.5) * 0.47) * W,
      y0: H * (0.831 + view.rise / 100),
      shape: names[shape],
      color,
      age: 0,
      life: 0.85 + (0.33 - y) * 0.8,
    };
    rising.push(r);
    if (sounded) {
      const started = window.universeFX?.rocket(x, false, r.shape, 0.76);
      if (
        !started &&
        !window.universeFX &&
        a[0] === 0 &&
        music &&
        !music.paused &&
        !music.muted &&
        voiceSilent()
      ) {
        firecrackers.play().catch(() => {});
        sounded = false;
      }
    }
  }
  function play(manual) {
    clear();
    if (!c || motion.matches || document.hidden) return false;
    start = previous = performance.now();
    running = true;
    converged = false;
    full = unlocked();
    sounded = manual && voiceSilent();
    document.body.classList.add("showtime");
    window.universeFX?.mix(active, true);
    bursts.push(...(full ? score : short));
    launch(bursts.shift());
    return true;
  }
  function explode(r) {
    const { shape, color, x, y } = r;
    const long = ["fall", "willow", "palm"].includes(shape),
      heart = shape === "heart",
      glitter = shape === "glitter";
    const ring = shape === "ring" || shape === "saturn";
    const n = Math.floor(
      (shape === "palm" ? 18 : heart ? 138 : ring ? 101 : 162) * [0.44, 0.74, 1, 1.27][quality],
    );
    const energy = Math.min(W * 0.42, H * 0.232) * (heart ? 1.18 : 0.94);
    if (sounded) window.universeFX?.rocket(x / W, true, shape, now > 14 ? 0.71 : 1);
    plumes.push({ x, y, color, age: 0, r: energy });
    for (let i = 0; i < n; i++) {
      if (particles.length >= [140, 260, 430, 580][quality]) particles.shift();
      const a = (i / n) * tau,
        jitter = random(0.974, 1.036),
        outer = ring || heart || shape === "chrysanthemum";
      const v = energy * (outer ? jitter : Math.sqrt(random(0.06, 1.1)));
      let vx = Math.cos(a) * v,
        vy = Math.sin(a) * v;
      if (heart) {
        vx = v * Math.sin(a) ** 3;
        vy =
          (-v * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))) /
          16;
      }
      if (shape === "saturn") {
        vy = vy * 0.36 - vx * 0.32;
        if (i % 3 === 0) {
          vx *= 0.49;
          vy = Math.sin(a) * v * 0.48;
        }
      }
      if (shape === "fall") {
        vy = -Math.abs(vy) * 0.41;
        vx *= 0.88;
      }
      if (shape === "palm") {
        vy -= v * 0.34;
        vx *= 0.79;
      }
      particles.push({
        x,
        y,
        vx,
        vy,
        age: 0,
        life: long ? random(2, 3.4) : random(1.14, 1.92),
        drag: long ? 1.12 : 1.42,
        color: glitter ? i % 5 : heart ? 1 : i % 9 ? color : 2,
        width: shape === "palm" ? 3 : random(0.75, 1.7),
        phase: random(0, 6.29),
        long,
        glitter,
        heart,
      });
    }
  }
  function dot(x, y, k, r, alpha) {
    c.globalAlpha = Math.min(1, Math.max(0, alpha));
    c.drawImage(lights[k], x - r, y - r, 2 * r, 2 * r);
  }
  function assemble() {
    const svg = $("#written svg"),
      box = svg.getBoundingClientRect();
    if (!box.width) return;
    for (const line of all("polyline", svg)) {
      const length = line.getTotalLength();
      for (let s = 0; s < length; s += lightMode ? 14 : 6) {
        const v = line.getPointAtLength(s);
        gather.push({
          x: Math.random() * W,
          y: Math.random() * H * 0.78,
          u: box.x + (box.width * v.x) / 482,
          v: box.y + (box.height * v.y) / 125,
          delay: Math.random() * 0.65,
        });
      }
    }
  }
  function tick(stamp) {
    if (!running || document.hidden) return;
    if (active !== 5 || motion.matches) {
      clear();
      return;
    }
    now = (stamp - start) / 1000;
    const dt = Math.min(0.24, (stamp - previous) / 1000);
    previous = stamp;
    c.clearRect(0, 0, W, H);
    c.globalCompositeOperation = "lighter";
    while (bursts.length && bursts[0][0] <= now) {
      // Preserve the timed shapes through a missed frame. Discard only stale
      // decorative launches after a long stall, keeping the heart.
      const a = bursts.shift();
      if (now - a[0] < 1.25 || a[3] === 7) launch(a);
    }
    for (let i = rising.length - 1; i >= 0; i--) {
      const r = rising[i];
      r.age += dt;
      const u = Math.min(1, r.age / r.life),
        at = (q) => [
          r.x0 + (r.x - r.x0) * q + Math.sin(q * 5) * 3,
          r.y0 + (r.y - r.y0) * (1 - (1 - q) ** 1.85),
        ];
      for (let j = 16; j >= 0; j--) {
        const q = u - j * 0.009;
        if (q < 0) continue;
        const [a, b] = at(q);
        dot(a + Math.sin(j * 13 + u * 55) * j * 0.13, b, 0, j ? 3 : 10, 1 - j / 17);
      }
      if (u >= 1) {
        rising.splice(i, 1);
        explode(r);
      }
    }
    for (let i = plumes.length - 1; i >= 0; i--) {
      const a = plumes[i];
      a.age += dt;
      if (a.age > 3.3) {
        plumes.splice(i, 1);
        continue;
      }
      const rad = a.r * (1.05 + 0.43 * a.age);
      c.globalAlpha = 0.28 * Math.exp(-a.age * 3) + 0.054 * Math.max(0, 1 - a.age / 3.3);
      c.drawImage(
        fades[a.color],
        a.x - rad + a.age * 13,
        a.y - rad - a.age * 9,
        2 * rad,
        rad * 1.83,
      );
      c.globalAlpha = 0.1 * Math.exp(-a.age * 2);
      c.drawImage(fades[a.color], a.x - W * 0.61, H * 0.38, W * 1.22, H * 0.6);
    }
    c.lineCap = "round";
    for (let i = particles.length - 1; i >= 0; i--) {
      const a = particles[i];
      a.age += dt;
      if (a.age >= a.life) {
        particles[i] = particles.at(-1);
        particles.pop();
        continue;
      }
      const u = a.age / a.life,
        drag = Math.exp(-dt * a.drag);
      // Integrate drag analytically so the shape is stable on a slow frame.
      const f = (1 - drag) / a.drag,
        fall = (a.heart ? 21 : a.long ? 79 : 50) / a.drag;
      a.x += f * a.vx;
      a.y += f * (a.vy - fall) + fall * dt;
      a.vx *= drag;
      a.vy = (a.vy - fall) * drag + fall;
      const alpha =
        Math.min(1, (1 - u) * 2.1) *
        (0.73 + 0.27 * Math.sin(a.phase + a.age * (a.glitter ? 46 : 17)));
      const tail = a.long ? 0.11 : 0.052;
      c.globalAlpha = alpha * 0.74;
      c.strokeStyle = palette[a.color];
      c.lineWidth = a.width * (1 - 0.62 * u);
      c.beginPath();
      c.moveTo(a.x - a.vx * tail, a.y - a.vy * tail);
      c.lineTo(a.x, a.y);
      c.stroke();
      dot(a.x, a.y, a.color, a.width * 3.6, alpha);
      if (a.long && !lightMode) dot(a.x - a.vx * 0.19, a.y - a.vy * 0.19, 0, 2, alpha * 0.73);
    }
    if (full && now > 19.7) {
      if (!converged) {
        converged = true;
        assemble();
      }
      for (const p of gather) {
        const u = clamp(0, 1, (now - 19.7 - p.delay) / 2.15),
          t = u * u * (3 - 2 * u);
        dot(
          p.x + (p.u - p.x) * t,
          p.y + (p.v - p.y) * t,
          0,
          3.7,
          Math.min(1, u * 6, Math.max(0, (24 - now) * 0.84)),
        );
      }
    }
    c.globalAlpha = 1;
    if (now > (full ? 25.8 : 7.6)) {
      clear();
      if (full) $("#lastStar").hidden = false;
    }
  }
  return {
    play,
    clear,
    tick,
    get running() {
      return running;
    },
  };
};

;
// app.js
"use strict";
gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });
const $ = (query, base = document) => base.querySelector(query);
const all = (query, base = document) => Array.from(base.querySelectorAll(query));
const scenes = all("section");
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const clamp = gsap.utils.clamp;
const tau = Math.PI * 2;

// A damped spring settles exactly at its destination.
function spring(t) {
  const f = (x) => 1 - Math.exp(-7.5 * x) * (Math.cos(11 * x) + 0.68 * Math.sin(11 * x));
  return f(t) / f(1);
}
const duration = (d) => (motion.matches ? 0 : d);
let active = 0;
const loops = new Map();
function animateInScene(i, target, options) {
  const anim = gsap.to(target, { ...options, paused: active !== i });
  if (!loops.has(i)) loops.set(i, []);
  loops.get(i).push(anim);
}
const links = scenes.map((s) => {
  const link = document.createElement("a");
  link.href = "#" + s.id;
  const label = document.createElement("span");
  label.textContent = s.getAttribute("aria-label");
  link.setAttribute("aria-label", label.textContent);
  link.append(label);
  $("nav").append(link);
  return link;
});
function focusScene(i) {
  if (i < 0 || i >= scenes.length) return;
  if (i !== active) leaveChapter(active);
  active = i;
  window.universeFX?.mix(i, false);
  window.cine?.change(i);
  if (i !== 4) resetEnvelope();
  for (const [id, tweens] of loops) {
    for (const tween of tweens) tween.paused(document.hidden || id !== active);
  }
  links.forEach((a, n) =>
    n === i ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current"),
  );
  gsap.to("#dusk", {
    opacity: i === 0 ? 0 : i === 5 ? 0.26 : 0.59,
    duration: duration(0.7),
    overwrite: true,
  });
  if (i === 5) {
    if (!window.film?.running) celebration(4);
  } else clearSparks();
}
const music = $("#music"),
  firecrackers = $("#firecrackers"),
  sound = $("#sound");
function stopFirecrackers() {
  window.universeFX?.stop("fire");
  firecrackers.pause();
  if (firecrackers.currentTime) firecrackers.currentTime = 0;
}
if (!window.universeFX) {
  music.volume = 0.2;
  sound.onclick = async () => {
    if (music.paused) await music.play().catch(() => {});
    else {
      music.pause();
      stopFirecrackers();
    }
    sound.setAttribute("aria-pressed", String(!music.paused));
    sound.setAttribute("aria-label", music.paused ? "Turn sound on" : "Turn sound off");
    $("#soundText").textContent = music.paused ? "Sound off" : "Sound on";
  };
}
$("#invitation .primary").addEventListener("click", () => window.universeFX?.play("invitation"));
function copyInto(target, title, body) {
  const h = document.createElement("h3"),
    p = document.createElement("p");
  h.textContent = title;
  p.textContent = body;
  target.replaceChildren(h, p);
  if (!motion.matches)
    gsap.fromTo(
      [h, p],
      { opacity: 0.82, y: 9 },
      { opacity: 1, y: 0, stagger: 0.06, duration: 0.42, ease: "power2.out" },
    );
}
const thoughts = [
  [
    52,
    134,
    "The calm you bring",
    "Some days my mind has a hundred tabs open. A few minutes with you and I can finally hear myself think.",
  ],
  [
    161,
    57,
    "You pay attention",
    "You notice when something’s a little off with me. I’ve been meaning to thank you for that.",
  ],
  [
    296,
    109,
    "That soft heart",
    "There’s such an honest kindness in you. I hope you know how rare that is.",
  ],
  [
    430,
    25,
    "“Nice mustache.”",
    "You caught me looking. I had about half a second to come up with an excuse. How did I do?",
  ],
  [
    545,
    130,
    "One unexpected favourite",
    "I used to skip the Khandvi. Then I found out how much you liked it, and now I’ll take a piece. Maybe two.",
  ],
];
const found = new Set();
const chart = $(".star-map"),
  threads = $(".threads"),
  thought = $("#thought");
const starButtons = [];
const depths = [-52, 12, 54, -18, 6];
let selectedStar = -1;

// Every star owns its half of each adjoining line. Discovery order is unrestricted.
function connectStar(i, x, y) {
  for (const neighbor of [thoughts[i - 1], thoughts[i + 1]]) {
    if (!neighbor) continue;
    const [u, v] = neighbor;
    const beam = document.createElementNS("http://www.w3.org/2000/svg", "path");
    beam.setAttribute("d", `M${x} ${y}L${(x + u) / 2} ${(y + v) / 2}`);
    beam.setAttribute("pathLength", "1");
    beam.dataset.from = String(i);
    threads.append(beam);
  }
}
function selectStar(i) {
  window.universeFX?.play("star", i);
  const b = starButtons[i];
  const [, , title, body] = thoughts[i];
  const firstTime = !found.has(i);
  const same = selectedStar === i;
  if (selectedStar >= 0 && !same) {
    const old = starButtons[selectedStar];
    old.classList.remove("selected");
    old.setAttribute("aria-pressed", "false");
    gsap.to($(".star-light", old), {
      z: depths[selectedStar],
      rotation: 0,
      duration: duration(0.45),
      ease: "power2.out",
      overwrite: true,
    });
  }
  selectedStar = i;
  found.add(i);
  b.classList.add("found", "selected");
  b.setAttribute("aria-pressed", "true");
  b.setAttribute("aria-label", "Read star " + (i + 1) + ", " + title);
  const nucleus = $(".star-light", b);
  if (same && !motion.matches) gsap.set(nucleus, { z: 72 });
  gsap.to(nucleus, {
    z: 132,
    rotation: 9,
    duration: duration(0.8),
    ease: spring,
    overwrite: true,
    force3D: true,
  });
  if (firstTime) {
    all('[data-from="' + i + '"]', threads).forEach((path) => path.classList.add("lit"));
    $("#starCount").textContent = found.size + " of 5 found";
    if (found.size === thoughts.length) {
      chart.classList.add("complete");
      window.cine?.heart(chart);
      $("#playHeart").hidden = false;
    }
  }
  copyInto(thought, title, body);
  if (!motion.matches)
    gsap.fromTo(
      chart,
      { scale: 1.048 },
      { scale: 1, duration: 0.86, ease: spring, overwrite: "auto" },
    );
  if (!motion.matches) {
    gsap.fromTo(
      thought,
      { z: -95, rotationX: -9 },
      { z: 0, rotationX: 0, overwrite: true, duration: 0.67, ease: "power3.out" },
    );
    glints(b);
  }
}
thoughts.forEach(([x, y], i) => {
  connectStar(i, x, y);
  const b = document.createElement("button");
  b.className = "star";
  b.setAttribute("aria-label", "Read star " + (i + 1));
  b.setAttribute("aria-pressed", "false");
  b.setAttribute("aria-controls", "thought");
  b.style.left = x / 6 + "%";
  b.style.top = y / 1.9 + "%";
  b.innerHTML = `<span class="star-light" aria-hidden="true">
      <span class="star-halo"></span>
      <svg viewBox="-24 -24 48 48">
        <circle r="19.5" fill="none" stroke="currentColor" stroke-width=".65" opacity=".62"/>
        <circle r="23" fill="none" stroke="currentColor" stroke-dasharray=".8 4.36" stroke-width="1.35" opacity=".64"/>
        <path d="M-10-10 10 10M-10 10 10-10" fill="none" stroke="currentColor" stroke-width=".7" opacity=".7"/>
        <use href="#spark" transform="scale(1.42 1.37)"/>
        <use href="#spark" fill="#fff6e8" transform="scale(.88 1.1)"/>
      </svg>
    </span>`;
  b.onclick = () => selectStar(i);
  starButtons.push(b);
  chart.append(b);
  gsap.set($(".star-light", b), { z: depths[i], force3D: true });
});
// Two baked title planes give a focus pull without filtering the scene or its photos.
function focusTitle(title, arrival) {
  if (lightMode || !window.CSS?.supports?.("filter", "blur(2px)")) return () => {};
  const sharp = document.createElement("span");
  const soft = document.createElement("span");
  soft.className = "soft-title";
  soft.inert = true;
  soft.setAttribute("aria-hidden", "true");
  // Decorative glyphs don't duplicate the title in selection, search or accessibility.
  for (const node of title.childNodes) {
    const layer =
      node.nodeType === Node.TEXT_NODE ? document.createElement("span") : node.cloneNode(false);
    if (node.textContent) layer.dataset.ink = node.textContent;
    soft.append(layer);
  }
  sharp.append(...title.childNodes);
  title.append(sharp, soft);
  arrival
    .fromTo(soft, { opacity: 0.88 }, { opacity: 0, duration: 0.52, ease: "sine.inOut" }, 0.08)
    .fromTo(sharp, { opacity: 0.45 }, { opacity: 1, duration: 0.48, ease: "sine.inOut" }, 0.1);
  return () => {
    soft.remove();
    sharp.replaceWith(...sharp.childNodes);
  };
}

// The invitation already leaves a star behind. Carry that small glint through
// the space between the remaining scenes on the same scroll timeline.
function crossingLight(scene, arrival) {
  if (lightMode) return () => {};
  const light = document.createElement("div");
  light.className = "crossing-light";
  light.setAttribute("aria-hidden", "true");
  light.innerHTML = `<i></i><svg viewBox="-16 -16 32 32"><use href="#spark"/></svg><i></i>`;
  scene.append(light);
  const star = $("svg", light);
  arrival
    .fromTo(light, { opacity: 0, y: 8 }, { opacity: 0.88, y: 0, duration: 0.4 }, 0.02)
    .fromTo(
      star,
      { rotation: -38, scale: 0.4 },
      { rotation: 0, scale: 1, duration: 0.46, ease: "power2.out" },
      0.06,
    )
    .fromTo(
      all("i", light),
      { scaleX: 0.04, opacity: 0 },
      { scaleX: 1, opacity: 0.78, duration: 0.34, stagger: 0.04 },
      0.1,
    )
    .to(light, { opacity: 0, y: -14, duration: 0.37 }, 0.45)
    .to(star, { scale: 0.42, rotation: 25, duration: 0.38 }, 0.49);
  return () => light.remove();
}

// The section stays in normal flow. Its child is the camera plane, so the
// measured scroll range doesn't move with the effect or alter anchor targets.
function chapterTransitions(calm) {
  const restore = [];
  const settle = (t) => 1 - (1 - t) ** 3 * Math.cos(t * Math.PI * 0.92);
  for (const scene of scenes.slice(1)) {
    const stage = scene.firstElementChild;
    const arrival = gsap.timeline({
      defaults: { ease: "sine.inOut", duration: 1 },
      scrollTrigger: {
        id: "enter-" + scene.id,
        trigger: scene,
        start: "top 96%",
        end: "top 16%",
        scrub: calm ? true : 0.14,
      },
    });
    arrival.fromTo(stage, { opacity: calm ? 0.94 : 0.74 }, { opacity: 1, duration: 0.32 }, 0);
    if (calm) continue;
    // Anchor the approach close to the title. Only shrink the album, never enlarge it.
    const album = scene.id === "album";
    arrival.fromTo(
      stage,
      { scale: album ? 0.88 : 0.8, transformOrigin: "50% 14%" },
      { scale: 1, ease: (t) => t * t * (3 - 2 * t), force3D: true },
      0,
    );
    const title = $("h2", scene);
    restore.push(focusTitle(title, arrival));
    const layers = all(
      "h2, .hint, .garden, .garden-path, .deck, .album-control, .progress, #time, .midnight-gifts, .primary, .replay",
      scene,
    ).filter((el) => !el.closest("#written"));
    layers.forEach((layer, i) => {
      const offset = Math.min(0.29, i * 0.06);
      arrival.fromTo(
        layer,
        { y: 14 + i * 3 },
        { y: 0, ease: settle, duration: 0.71, force3D: true },
        offset,
      );
    });
    if (scene.id === "stars") enterConstellation(arrival);
    else restore.push(crossingLight(scene, arrival));
    if (scene === scenes[scenes.length - 1]) continue;
    // Native scrolling can stop mid-transition. Keep the outgoing content fully legible.
    gsap
      .timeline({
        defaults: { ease: "sine.inOut", duration: 1, immediateRender: false },
        scrollTrigger: {
          id: "exit-" + scene.id,
          trigger: scene,
          start: "bottom 67%",
          end: "bottom 6%",
          scrub: 0.14,
        },
      })
      .fromTo(stage, { y: 0 }, { y: -28, force3D: true }, 0);
  }
  return () => {
    for (const undo of restore) undo();
  };
}

function enterConstellation(intro) {
  intro
    .from(".sky-chart", { scale: 0.83, opacity: 0.38, ease: "power2.out" }, 0)
    .from(".threads", { opacity: 0.2, duration: 0.64 }, 0.18)
    .from(
      ".star",
      {
        z: (i) => -180 + depths[i],
        opacity: 0.86,
        stagger: 0.055,
        duration: 0.74,
        ease: "power2.out",
        force3D: true,
      },
      0.04,
    );
  animateInScene(1, ".star-halo", {
    scale: 1.19,
    opacity: 0.56,
    duration: 1.85,
    stagger: 0.27,
    repeat: -1,
    yoyo: true,
    ease: "sine.inOut",
  });
}
const wishes = [
  [
    "Wonder",
    "#ffb7bf",
    "#af4364",
    "May a plan you make on a whim turn into your favourite adventure.",
  ],
  [
    "Joy",
    "#ffe4a6",
    "#cf6c46",
    "I hope you laugh so hard this year that you have to start the same story all over again.",
  ],
  [
    "Courage",
    "#cbb1ff",
    "#6744ae",
    "When a dream feels a little too big, I hope you give yourself a chance to go for it anyway.",
  ],
];
wishes.forEach(plantFlower);
const photos = [
  [
    "celebration",
    "Sakhi in pink and white holding a diya",
    "A little light",
    "Some people carry a little light wherever they go.",
  ],
  [
    "grace",
    "Sakhi in a yellow saree",
    "A touch of sunshine",
    "Simplicity looks exceptionally beautiful on you.",
  ],
  [
    "food",
    "Sakhi giving the camera a look at a restaurant",
    "That look",
    "This is exactly the look that makes me want to annoy you a little more.",
  ],
  [
    "flowers",
    "Sakhi smelling flowers at a café",
    "A wish for you",
    "I hope 2027 gives you as many reasons to smile as you've given me.",
  ],
  [
    "golden",
    "Sakhi in green wearing gold earrings",
    "My favourite",
    "There's something about this picture that makes me smile every single time. Maybe because it's so effortlessly you.",
  ],
];
const deck = $(".deck"),
  cards = [],
  thumbs = [];
let photo = -1;
photos.forEach(([file, alt, title], i) => {
  const card = document.createElement("figure"),
    img = new Image();
  img.loading = "lazy";
  img.src = "photos/" + file + ".webp";
  img.alt = alt;
  img.decoding = "async";
  img.draggable = false;
  card.append(img);
  if (file === "golden") prepareCard(card);
  cards.push(card);
  deck.append(card);
  const thumb = document.createElement("button");
  thumb.setAttribute("aria-label", title);
  const tiny = img.cloneNode();
  tiny.alt = "";
  thumb.append(tiny);
  thumb.onclick = () => choose(i);
  thumbs.push(thumb);
  $(".thumbs").append(thumb);
});
function pose(depth) {
  return {
    x: 0,
    xPercent: [0, 8, -7][depth] || 0,
    y: depth ? 8 : 0,
    z: -Math.min(depth, 3) * 65,
    rotation: [-2, 6, -8][depth] || 0,
    rotationY: 0,
    rotationX: 0,
    scale: depth ? 0.94 : 1,
    opacity: depth < 3 ? 1 : 0,
    force3D: true,
  };
}
let turn, drag;
function choose(i, direction = 0, speed = 1) {
  i = (i + cards.length) % cards.length;
  if (i === photo) return;
  resetCard();
  if (turn) turn.progress(1).kill();
  const old = photo;
  photo = i;
  const favorite = photos[i][0] === "golden";
  const animate = old >= 0 && !motion.matches;
  const side = direction || (i > old ? -1 : 1);
  if (old >= 0) window.universeFX?.play("photo", side, speed);
  const exitDistance = deck.clientWidth * 0.6;
  turn = gsap.timeline();
  cards.forEach((card, n) => {
    gsap.killTweensOf(card);
    const depth = (n - i + cards.length) % cards.length;
    card.setAttribute("aria-hidden", String(depth !== 0));
    thumbs[n].setAttribute("aria-pressed", String(n === i));
    const under = 10 - depth;
    if (!animate) return void gsap.set(card, { ...pose(depth), zIndex: under });
    if (n === old) {
      gsap.set(card, { zIndex: 14 });
      turn
        .to(
          card,
          {
            x: side * exitDistance,
            y: -25,
            z: 55,
            rotation: side * 18,
            rotationY: side * 26,
            duration: 0.28 / speed,
            ease: "power2.inOut",
          },
          0,
        )
        .set(card, { zIndex: under }, 0.28 / speed)
        .to(card, { ...pose(depth), duration: 0.44, ease: "power3.out" }, 0.28);
    } else {
      gsap.set(card, { zIndex: under });
      if (depth === 0) {
        turn.fromTo(
          card,
          { z: -84, rotationY: -side * 10, opacity: 1 },
          { ...pose(0), duration: favorite ? 0.95 : 0.68, ease: spring },
          0.12,
        );
      } else turn.to(card, { ...pose(depth), duration: 0.45, ease: "power2.out" }, 0);
    }
  });
  deck.classList.toggle("favorite", favorite);
  $("#flipHint").hidden = !favorite;
  copyInto($(".caption"), photos[i][2], photos[i][3]);
  if (animate && favorite)
    turn.call(
      () => {
        if (active === 3) glints($(".caption h3"));
      },
      [],
      0.44,
    );
}
choose(0);
deck.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  if (turn) turn.progress(1);
  drag = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    w: deck.clientWidth,
    at: performance.now(),
  };
  deck.setPointerCapture(e.pointerId);
  if (deck.classList.contains("favorite")) beginHold();
};
deck.onpointermove = (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 11) cancelHold();
  if (motion.matches) return;
  const dx = clamp(-drag.w * 0.55, drag.w * 0.55, e.clientX - drag.x);
  if (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
  gsap.set(cards[photo], {
    x: dx * 0.82,
    rotation: -2 + (dx / drag.w) * 20,
    rotationY: (dx / drag.w) * 27,
    force3D: true,
  });
};
function finishDrag(e) {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  const velocity = Math.abs(dx) / Math.max(24, performance.now() - drag.at);
  cancelHold();
  drag = null;
  if (
    e.type === "pointerup" &&
    (Math.abs(dx) > 34 || (Math.abs(dx) > 19 && velocity > 0.48)) &&
    Math.abs(dx) > Math.abs(dy)
  ) {
    choose(photo + (dx < 0 ? 1 : -1), Math.sign(dx), clamp(0.87, 1.32, 0.87 + velocity * 0.39));
  } else
    gsap.to(cards[photo], {
      ...pose(0),
      duration: duration(0.4),
      overwrite: true,
      ease: "power2.out",
    });
}
deck.onpointerup = deck.onpointercancel = deck.onlostpointercapture = finishDrag;
$(".thumbs").onkeydown = (e) => {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const step = e.key === "ArrowLeft" ? -1 : 1;
    choose(photo + step, -step);
    thumbs[photo].focus({ preventScroll: true });
  }
};
const note = $("#note"),
  envelope = $("#envelope");
let opening;
function showNote(short) {
  if (document.hidden || note.open || (short && !unlocked())) return;
  $("#long").hidden = short;
  $("#short").hidden = !short;
  note.setAttribute("aria-labelledby", short ? "ps" : "salutation");
  note.showModal();
  note.scrollTop = 0;
  gsap.fromTo(
    note,
    {
      opacity: 0,
      transformPerspective: 1100,
      rotationX: short ? 0 : -48,
      y: short ? 12 : 48,
      scale: short ? 0.95 : 0.84,
    },
    {
      opacity: 1,
      rotationX: 0,
      y: 0,
      scale: 1,
      duration: duration(0.57),
      ease: "power3.out",
      overwrite: true,
    },
  );
}
function resetEnvelope() {
  if (!opening) return;
  opening.kill();
  all(".chip", envelope).forEach((el) => el.remove());
  gsap.set("#envelope .crease, #envelope .crease i", { clearProps: "transform,opacity" });
  opening = null;
  gsap.set("#envelope .wax, #envelope .flap, #envelope .paper", {
    clearProps: "transform,opacity,zIndex",
  });
}
function unseal() {
  if (opening || note.open) return;
  window.universeFX?.play("letter");
  if (motion.matches) return showNote(false);
  const chips = Array.from({ length: 9 }, () => {
    const chip = document.createElement("i");
    chip.className = "chip";
    envelope.append(chip);
    return chip;
  });
  opening = gsap.timeline({
    onComplete: () => {
      showNote(false);
      resetEnvelope();
    },
  });
  opening
    .to(".wax", { scale: 0.93, duration: 0.13, ease: "power2.out" })
    .to(
      ".left-seal",
      { xPercent: -65, yPercent: 37, rotation: -33, opacity: 0, duration: 0.42 },
      0.13,
    )
    .to(
      ".right-seal",
      { xPercent: 64, yPercent: 64, rotation: 30, opacity: 0, duration: 0.46 },
      0.13,
    )
    .fromTo(
      chips,
      { opacity: 1 },
      {
        x: () => random(-58, 58),
        y: () => random(26, 80),
        rotation: () => random(-230, 230),
        opacity: 0,
        stagger: 0.016,
        duration: 0.54,
        ease: "power2.in",
      },
      0.13,
    )
    .to(".flap", { rotationX: 178, duration: 0.62, ease: "power3.inOut" }, 0.4)
    .set(".flap", { zIndex: 0 }, 0.75)
    .to(".paper", { yPercent: -63, rotation: 5, duration: 0.84, ease: "power3.inOut" }, 0.9)
    .set(".paper", { zIndex: 6 }, 1.57)
    .to(".paper", { yPercent: -24, rotation: 6, duration: 0.75, ease: "power3.out" }, 1.63)
    .fromTo(
      ".crease, .crease i",
      { rotationX: 176, opacity: 0 },
      { rotationX: 0, opacity: 1, stagger: 0.27, duration: 0.68, ease: "power2.out" },
      1.64,
    );
}
envelope.onclick = $("#read").onclick = unseal;
$("#ps").onclick = () => {
  resetEnvelope();
  window.universeFX?.play("note");
  showNote(true);
};
note.onclick = (e) => {
  if (e.target === note) note.close();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    window.film?.clear();
    stopFirecrackers();
    resetEnvelope();
    if (note.open) note.close();
  }
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") resetEnvelope();
});
const deadline = Date.parse("2027-01-01T00:00:00+05:30");
let previewing = false;
const unlocked = () => previewing || Date.now() >= deadline;
initSurprises();
let lastRemaining = null;
function countDown() {
  const remain = previewing ? 0 : Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  if (remain === lastRemaining) return;
  const wasLocked = lastRemaining > 0;
  document.body.classList.toggle("newYear", !remain);
  if (remain) $("#lastStar").hidden = true;
  $("#time").hidden = !remain;
  $("#lock").hidden = !remain;
  $("#ps").hidden = !!remain;
  $("#celebrate").hidden = motion.matches && !!remain;
  $("#hear").hidden = !!remain || !voiceFile;
  if (!remain) {
    if (voiceFile) {
      const player = $("#voice");
      player.preload = "auto";
      player.src = voiceFile;
    }
    if (wasLocked) {
      ScrollTrigger.refresh();
      if (active === 5 && !document.hidden) {
        midnightShow(false);
      }
    }
  } else {
    const parts = [
      Math.floor(remain / 86400),
      Math.floor(remain / 3600) % 24,
      Math.floor(remain / 60) % 60,
      remain % 60,
    ];
    if (!$("#time").children.length)
      $("#time").innerHTML = ["Days", "Hours", "Mins", "Secs"]
        .map((label) => "<div><b></b>" + label + "</div>")
        .join("");
    all("#time b").forEach((el, i) => {
      let v = String(parts[i]).padStart(2, "0");
      if (el.textContent !== v) el.textContent = v;
    });
  }
  lastRemaining = remain;
}
countDown();
if (lastRemaining) {
  const watch = setInterval(() => {
    countDown();
    if (Date.now() >= deadline) clearInterval(watch);
  }, 1000);
  document.addEventListener("visibilitychange", countDown);
  window.addEventListener("pageshow", countDown);
}

const cores = navigator.hardwareConcurrency || 8;
const memory = navigator.deviceMemory || 8;
const profiles = [
  {
    name: "low",
    dpr: 1.25,
    pixels: 1050000,
    stars: 38,
    flies: 6,
    strips: 12,
    skyHz: 30,
    lakeHz: 15,
  },
  {
    name: "medium",
    dpr: 1.65,
    pixels: 1800000,
    stars: 76,
    flies: 12,
    strips: 22,
    skyHz: 40,
    lakeHz: 24,
  },
  {
    name: "high",
    dpr: 2,
    pixels: 3400000,
    stars: 144,
    flies: 20,
    strips: 34,
    skyHz: 60,
    lakeHz: 30,
  },
  {
    name: "ultra",
    dpr: 2,
    pixels: 3800000,
    stars: 195,
    flies: 26,
    strips: 42,
    skyHz: 60,
    lakeHz: 36,
  },
];
let quality =
  memory <= 2 || cores <= 2 || navigator.connection?.saveData
    ? 0
    : memory <= 4 || cores <= 6
      ? 1
      : memory >= 8 && cores >= 8
        ? 3
        : 2;
let profile = profiles[quality],
  lightMode = quality === 0,
  pressure = 0;
function context(canvas) {
  try {
    return canvas.getContext("2d");
  } catch {
    return null;
  }
}
const night = $("#night"),
  fire = $("#fire"),
  water = $(".lake"),
  heavens = $(".sky img");
let sky = context(night),
  fx = context(fire),
  flies = context($("#fireflies")),
  ripple = context($("#ripples")),
  mirror = context(document.createElement("canvas"));
// Cache the compressed sky texture only on source or viewport changes.
const lakeSky = context(document.createElement("canvas"));
let hasLakeSky = false;
function cacheSky() {
  hasLakeSky = false;
  if (!lakeSky || !ripple || !heavens.complete || !heavens.naturalWidth) return;
  try {
    const texture = lakeSky.canvas;
    texture.width = Math.min(ripple.canvas.width, 1280);
    texture.height = Math.min(ripple.canvas.height, 360);
    lakeSky.drawImage(heavens, 0, 0, texture.width, texture.height);
    hasLakeSky = true;
  } catch {
    /* The original lake artwork stays visible. */
  }
}
heavens.addEventListener("load", cacheSky);
let nextSky = 0,
  nextRipple = 0;
let W = 0,
  H = 0,
  D = 1,
  dust = [],
  sparks = [],
  launches = [],
  cleared = true;
const random = (lo, hi) => lo + Math.random() * (hi - lo);
const palette = ["#ffdf9b", "#ffd2c8", "#fff6dc", "#dfb7ff", "#b5dfff"];
function sprite(color) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = context(c);
  if (!g) return c;
  const f = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  f.addColorStop(0, "#fff");
  f.addColorStop(0.08, color);
  f.addColorStop(0.2, color + "88");
  f.addColorStop(1, color + "00");
  g.fillStyle = f;
  g.fillRect(0, 0, 64, 64);
  return c;
}
const lights = palette.map(sprite);
// Use the same camera values for the CSS planes and their inverted images.
const homeView = { sky: 1, skyX: 0, stars: 1, starX: 0, lake: 1, lakeX: 0, rise: 0 };
const view = { ...homeView };
const lakeRipples = [];
const fireflies = Array.from({ length: 26 }, (_, i) => {
  const x = random(0.03, 0.31);
  return {
    x: i % 2 ? x : 1 - x,
    y: random(0.1, 0.49) + x * 1.42,
    phase: random(0, tau),
    speed: random(0.48, 1.16),
    r: random(7, 17),
  };
});
function drawFlies(t) {
  flies.clearRect(0, 0, W, H * 0.19);
  for (let i = 0; i < profile.flies; i++) {
    const f = fireflies[i],
      p = t * f.speed + f.phase;
    const x = W * f.x + Math.cos(p * 0.58) * 12,
      y = H * 0.19 * f.y + Math.sin(p) * 6;
    flies.globalAlpha = 0.12 + 0.84 * ((1 + Math.sin(p * 1.6)) * 0.5) ** 2;
    flies.drawImage(lights[0], x - f.r / 2, y - f.r / 2, f.r, f.r);
  }
}
const flecks = Array.from({ length: 68 }, (_, i) => ({
  y: (i + Math.random()) / 68,
  offset: (Math.random() + Math.random() - 1) * 0.16,
  phase: Math.random() * tau,
  span: random(0.005, 0.048),
}));
let waterWidth, waterHeight;
window.addEventListener(
  "click",
  (e) => {
    if (e.target.closest("button,a,input,dialog,[role=button]")) return;
    const r = water.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom || !r.width || !r.height) return;
    window.universeFX?.play("water", e.clientX / W - 0.5);
    if (!ripple || motion.matches) return;
    if (lakeRipples.length >= 3) lakeRipples.shift();
    lakeRipples.push({
      x: (e.clientX - r.left) / r.width,
      y: (e.clientY - r.top) / r.height,
      start: gsap.ticker.time,
    });
    nextRipple = 0;
  },
  { passive: true },
);
let lakeShader = null,
  glOff = false;
const glCanvas = $("#lakeGl"),
  rockets = $("#rockets");
function drawReflection(t) {
  const w = mirror.canvas.width,
    h = mirror.canvas.height;
  const horizon = 0.831 + view.rise / 100;
  // Compensate for the nearer lake's horizontal parallax. No pixel reads.
  mirror.setTransform(1, 0, 0, -1, 0, h);
  mirror.clearRect(0, 0, w, h);
  function reflect(layer, scale, offset, alpha) {
    const sw = (w * scale) / view.lake,
      sh = (h * scale * 0.831) / horizon;
    const x = (w - sw) / 2 + (w * (offset - view.lakeX)) / (100 * view.lake);
    mirror.globalAlpha = alpha;
    mirror.drawImage(layer, x, h - sh - (h * view.rise) / (100 * horizon), sw, sh);
  }
  if (hasLakeSky) reflect(lakeSky.canvas, view.sky, view.skyX, 0.22);
  if (sky) reflect(night, view.stars, view.starX, 0.76);
  const lunar = 0.5 + ((W <= 780 ? 0.166 : 0.195) - 0.5 - view.lakeX / 100) / view.lake;
  mirror.globalAlpha = 0.8;
  if (window.film?.running) reflect(rockets, 1, 0, 1);
  // The reflection stretches from horizon to foreground at grazing angles.
  function gleam(x, size, col) {
    const g = mirror.createLinearGradient((x - size) * w, 0, (x + size) * w, 0);
    g.addColorStop(0, "transparent");
    g.addColorStop(0.5, col);
    g.addColorStop(1, "transparent");
    mirror.fillStyle = g;
    mirror.fillRect((x - size) * w, 0, 2 * size * w, h);
  }
  gleam(lunar, 0.038, "#ffd7a54f");
  if (!$("#pilgrim").hidden)
    gleam(0.5 + (0.135 - view.lakeX / 100) / view.lake, 0.027, "#ffb15276");
  if (!glOff && quality >= 1 && window.makeLake) {
    try {
      lakeShader ??= window.makeLake(glCanvas);
      if (lakeShader?.(t, mirror.canvas, lakeRipples, lunar, [0, 0.55, 0.78, 1][quality])) {
        glCanvas.hidden = false;
        return;
      }
      glOff = true;
    } catch {
      glOff = true;
    }
  }
  glCanvas.hidden = true;
  ripple.globalAlpha = 1;
  const n = Math.max(27, profile.strips);
  // Short ripples at the horizon, broader waves in the foreground.
  for (let i = 0; i < n; i++) {
    const y = Math.round(h * (i / n) ** 1.36),
      bottom = Math.round(h * ((i + 1) / n) ** 1.36);
    if (y === bottom) continue;
    const u = y / h,
      wave = Math.sin(i * 2.5 + t * 1.24) + Math.sin(i * 0.9 - t * 0.8) * 0.56;
    const shift = (1.3 + u * 5) * wave;
    ripple.globalAlpha = Math.min(1, (u + 0.004) * 9, (1 - u) * 4);
    ripple.drawImage(
      mirror.canvas,
      0,
      y,
      w,
      bottom - y,
      shift,
      (waterHeight * y) / h,
      W,
      (waterHeight * (bottom - y)) / h,
    );
  }
}
function shimmer(t) {
  ripple.clearRect(0, 0, waterWidth, waterHeight);
  if (mirror) {
    try {
      drawReflection(t);
    } catch {
      mirror = null;
    }
  }
  ripple.fillStyle = "#ffdaa2";
  for (let i = 0; i < flecks.length; i += lightMode ? 2 : 1) {
    const f = flecks[i],
      p = f.phase + t * (0.6 + f.y * 0.56),
      pulse = (1 + Math.sin(p * 1.5)) * 0.5;
    const w = waterWidth * f.span * (0.22 + pulse) * (0.45 + f.y);
    const x = (0.5 + f.offset * (0.36 + 0.72 * f.y) + 0.014 * Math.cos(p)) * waterWidth;
    const y = f.y * (waterHeight - 3) + 1.5 + Math.sin(p) * 1.4;
    ripple.globalAlpha = 0.45 * pulse * pulse * (1 - f.y * 0.86);
    ripple.fillRect(x - w / 2, y, w, 0.65 + f.y);
  }
  ripple.strokeStyle = "#ffdaa2";
  for (let j = lakeRipples.length - 1; j >= 0; j--) {
    const tap = lakeRipples[j],
      age = t - tap.start;
    if (age > 2.35) {
      lakeRipples.splice(j, 1);
      continue;
    }
    for (let i = 0; i < 3; i++) {
      const progress = (age - i * 0.19) / 1.96;
      if (progress <= 0 || progress >= 1) continue;
      const radius = (1 - (1 - progress) ** 2.4) * Math.min(125, W * 0.31);
      ripple.lineWidth = 1.35 - progress;
      ripple.globalAlpha = Math.min(1, progress * 14) * (1 - progress) ** 2 * (0.76 - i * 0.14);
      ripple.beginPath();
      ripple.ellipse(
        tap.x * W,
        tap.y * waterHeight,
        radius,
        radius * (0.14 + tap.y * 0.13),
        0,
        0,
        tau,
      );
      ripple.stroke();
    }
  }
  ripple.globalAlpha = 1;
}
function travel() {
  Object.assign(view, homeView);
  const mist = gsap.to(".mist", {
    xPercent: 6,
    yPercent: -2,
    opacity: 0.68,
    yoyo: true,
    repeat: -1,
    duration: 9.3,
    ease: "sine.inOut",
  });
  const haze = gsap.to(".nebula", {
    opacity: 0.58,
    yoyo: true,
    repeat: -1,
    duration: 6.7,
    ease: "sine.inOut",
  });
  function pauseAir() {
    mist.paused(document.hidden);
    haze.paused(document.hidden);
  }
  document.addEventListener("visibilitychange", pauseAir);
  pauseAir();
  const camera = gsap.timeline({
    defaults: { ease: "sine.inOut", duration: 1 },
    scrollTrigger: { trigger: "main", start: "top top", end: "bottom bottom", scrub: 0.35 },
  });
  // Moving the shoreline faster than the ridges establishes depth without pinning the page.
  const views = [
    [1.04, 1.12, 1.22, 1.38, -4, 1],
    [1.08, 1.06, 1.13, 1.15, -1, -1],
    [1.12, 1.17, 1.28, 1.49, -5, 1],
    [1.16, 1.09, 1.16, 1.26, -2, -1],
    [1.21, 1.03, 1.05, 1.07, -3, 0],
  ];
  views.forEach(([skyScale, mountain, trees, near, rise, direction], i) => {
    camera
      .to(
        view,
        {
          sky: skyScale,
          skyX: direction * 0.8,
          stars: 1 + (i + 1) * 0.092,
          starX: direction * 3,
          lake: trees,
          lakeX: direction * 2.6,
          rise,
        },
        i,
      )
      .to(
        ".nebula",
        { scale: 1 + (i + 1) * 0.058, xPercent: direction * 3.7, yPercent: rise * 0.8 },
        i,
      )
      .to(".sky", { scale: skyScale, xPercent: direction * 0.8 }, i)
      .to("#night", { scale: 1 + (i + 1) * 0.092, xPercent: direction * 3 }, i)
      .to(".terrain", { yPercent: rise }, i)
      .to(
        ".peaks",
        { scaleX: mountain, scaleY: 1 + (mountain - 1) * 0.37, xPercent: direction * 1.2 },
        i,
      )
      .to(
        ".forest",
        { scaleX: trees, scaleY: 1 + (trees - 1) * 0.62, xPercent: direction * 2.6 },
        i,
      )
      .to(".lake", { scaleY: 1 - rise / 16, scaleX: trees, xPercent: direction * 2.6 }, i)
      .to(".shore", { scaleX: near, scaleY: near - rise / 14, xPercent: direction * 5 }, i);
  });
  return () => document.removeEventListener("visibilitychange", pauseAir);
}
function animateOrb() {
  const orb = $(".orbit"),
    planet = $(".planet");
  const oscillate = (target, properties, duration) =>
    animateInScene(0, target, {
      ...properties,
      force3D: true,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
      duration,
    });
  oscillate(".float", { yPercent: -3.2 }, 3.1);
  oscillate(".outer", { rotation: -19 }, 6.8);
  oscillate(".inner", { rotation: 11 }, 5.9);
  oscillate(".rings", { rotation: 11 }, 8.8);
  // Match speed at the seam while varying angular velocity through each orbit.
  const orbitEase = (t) => t - (0.21 * Math.sin(t * tau)) / tau;
  for (const [which, turn, seconds] of [
    ["outer", "+=360", 14],
    ["inner", "-=360", 19],
  ]) {
    const ring = $("." + which + " .runner");
    animateInScene(0, ring, {
      rotation: turn,
      duration: seconds,
      repeat: -1,
      ease: orbitEase,
      force3D: true,
    });
    // Counter-rotate the small lights to keep them facing the viewer.
    const offset = which === "outer" ? 25 : 154;
    const slope = which === "outer" ? 57 : 59;
    const beads = all(".moonlet", ring);
    gsap.set(beads, { rotation: -offset, rotationX: -slope, rotationY: 0 });
    animateInScene(0, beads, {
      rotation: which === "outer" ? "-=360" : "+=360",
      duration: seconds,
      repeat: -1,
      ease: orbitEase,
      force3D: true,
    });
  }
  const follow = { duration: 0.78, ease: spring };
  const rx = gsap.quickTo(planet, "rotationX", follow);
  const ry = gsap.quickTo(planet, "rotationY", follow);
  const glint = gsap.quickTo(".rim", "rotation", { duration: 0.91, ease: spring });
  let bounds;
  function tilt(e) {
    if (!e.isPrimary || active !== 0) return;
    if (!bounds || e.type === "pointerdown") bounds = orb.getBoundingClientRect();
    const x = clamp(-1, 1, (2 * (e.clientX - bounds.left)) / bounds.width - 1);
    const y = clamp(-1, 1, (2 * (e.clientY - bounds.top)) / bounds.height - 1);
    ry(x * 4);
    rx(-y * 2.6);
    glint(x * 58 + y * 17);
  }
  function level() {
    bounds = null;
    rx(0);
    ry(0);
    glint(0);
  }
  const events = {
    pointerdown: tilt,
    pointermove: tilt,
    pointerleave: level,
    pointercancel: level,
    pointerup: level,
  };
  for (const name in events) orb.addEventListener(name, events[name], { passive: true });
  const retreat = gsap.timeline({
    defaults: { ease: "sine.inOut", duration: 1, force3D: true },
    scrollTrigger: {
      id: "heroRetreat",
      trigger: "#invitation",
      start: "top top",
      end: "65% top",
      scrub: 0.2,
      invalidateOnRefresh: true,
    },
  });
  retreat
    .to(".orbit", { y: () => innerHeight * 0.4, ease: "sine.inOut" }, 0)
    .to(".float", { scale: 0.035, duration: 0.84, ease: "power1.inOut" }, 0)
    .to(".float", { opacity: 0, duration: 0.23 }, 0.59)
    .fromTo(
      ".wish-star",
      { opacity: 0, scale: 1.4, rotation: -18 },
      { opacity: 1, scale: 0.78, rotation: 8, duration: 0.19 },
      0.58,
    )
    .to(".wish-star", { opacity: 0, scale: 0.17, rotation: 33, duration: 0.23 }, 0.77)
    .to(".hero-copy", { autoAlpha: 0, scale: 0.84, y: () => innerHeight * 0.21, duration: 0.72 }, 0)
    .to(".scroll", { autoAlpha: 0, duration: 0.26 }, 0);
  return () => {
    for (const name in events) orb.removeEventListener(name, events[name]);
  };
}

function size() {
  const oldWidth = W,
    oldHeight = H;
  W = innerWidth;
  H = innerHeight;
  D = Math.min(devicePixelRatio || 1, profile.dpr, Math.sqrt(profile.pixels / Math.max(1, W * H)));
  waterWidth = W;
  waterHeight = H * 0.17;
  document.documentElement.dataset.quality = profile.name;
  for (const [ctx, height] of [
    [sky, H * 0.831],
    [context(rockets), H],
    [fx, H],
    [flies, H * 0.19],
    [ripple, waterHeight],
    [mirror, waterHeight],
  ]) {
    if (!ctx) continue;
    ctx.canvas.width = Math.max(1, Math.round(W * D));
    ctx.canvas.height = Math.max(1, Math.round(height * D));
    ctx.setTransform(D, 0, 0, D, 0, 0);
  }
  cacheSky();
  if (dust.length && oldWidth && oldHeight) {
    for (const point of dust) {
      point.y *= H / oldHeight;
      point.x *= W / oldWidth;
    }
  } else {
    dust = Array.from({ length: profiles.at(-1).stars }, (_, i) => ({
      x: Math.random() * W,
      y: random(0, H * 0.82),
      r: i % 11 === 0 ? random(16, 22) : random(3, 12),
      phase: random(0, tau),
      speed: random(0.46, 1.64),
      light: lights[i % 5],
    }));
  }
  nextSky = nextRipple = 0;
  if (motion.matches) stillSky();
}
function stillSky() {
  glCanvas.hidden = true;
  window.film?.clear();
  lakeRipples.length = 0;
  Object.assign(view, homeView);
  ripple?.clearRect(0, 0, W, H);
  flies?.clearRect(0, 0, W, H);
  if (sky)
    try {
      drawSky(0);
    } catch {
      sky = null;
    }
}
const wishPanel = $("#skyWish");
let timer;
function scheduleResize() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!wishPanel.open) size();
  }, 130);
}
window.addEventListener("resize", scheduleResize);
wishPanel.addEventListener("close", () => {
  if (W !== innerWidth || H !== innerHeight) scheduleResize();
});
size();
function drawSky(t) {
  sky.clearRect(0, 0, W, H);
  const count = Math.min(profile.stars, Math.round(84 + (W * H) / 5200));
  for (let i = 0; i < count; i++) {
    const s = dust[i],
      phase = t * s.speed + s.phase;
    const x = s.x + Math.cos(phase * 0.22) * 8,
      y = s.y + Math.sin(phase * 0.35) * 7;
    sky.globalAlpha = 0.51 + 0.42 * Math.sin(phase);
    sky.drawImage(s.light, x - s.r / 2, y - s.r / 2, s.r, s.r);
  }
  window.cine?.meteor(t);
  // A few very faint crossing trails occasionally accompany the main star.
  if (!motion.matches && !lightMode && !window.film?.running) {
    for (let k = 0; k < 3; k++) {
      const phase = ((t % 37) - 16 - k * 0.57) / 1.4;
      if (phase < 0 || phase >= 1) continue;
      const x = W * (0.85 - 0.52 * phase - 0.09 * k),
        y = H * (0.07 + 0.22 * phase + 0.06 * k);
      sky.globalAlpha = Math.sin(phase * Math.PI) * 0.67;
      const streak = sky.createLinearGradient(x, y, x + 51, y - 28);
      streak.addColorStop(0, "#fff1ce");
      streak.addColorStop(1, "#fff1ce00");
      sky.strokeStyle = streak;
      sky.lineWidth = 0.95;
      sky.beginPath();
      sky.moveTo(x, y);
      sky.lineTo(x + 51, y - 28);
      sky.stroke();
    }
  }
  const cycle = Math.floor(t / 10.7);
  const u = ((t % 10.7) - 2.6) / 2.65;
  if (!motion.matches && u > 0 && u < 1) {
    const phase = 1 - (1 - u) ** 1.72,
      dir = cycle % 2 ? 1 : -1;
    const distance = Math.min(W * 0.48, H * 0.66);
    const x = W * (dir > 0 ? 0.12 : 0.88) + dir * distance * phase;
    const y = H * (0.08 + 0.024 * (cycle % 3)) + distance * phase * 0.43;
    const length = distance * 0.52 * Math.sin(Math.PI * u) ** 0.65;
    const tx = x - dir * length,
      ty = y - length * 0.43;
    const grad = sky.createLinearGradient(tx, ty, x, y);
    grad.addColorStop(0, "#ffebd000");
    grad.addColorStop(0.58, "#ffd2c844");
    grad.addColorStop(1, "#fff6dc");
    sky.globalAlpha = Math.sin(u * Math.PI) ** 1.5 * 0.94;
    sky.strokeStyle = grad;
    sky.lineWidth = 1.15;
    sky.beginPath();
    sky.moveTo(tx, ty);
    sky.lineTo(x, y);
    sky.stroke();
    sky.drawImage(lights[2], x - 12, y - 12, 24, 24);
  }
  sky.globalAlpha = 1;
}
function spray(x, y, count, reach, light) {
  if (!fx) return;
  const cap = W < 750 ? 420 : 780;
  for (let i = 0; i < count && sparks.length < cap; i++) {
    const angle = (i / count) * tau + random(-0.03, 0.03),
      v = reach * random(0.45, 1.16);
    sparks.push({
      x,
      y,
      dx: Math.cos(angle) * v,
      dy: Math.sin(angle) * v,
      age: 0,
      life: random(0.65, 1.52),
      r: random(5, 13),
      trail: count > 50,
      light: lights[light ?? i % 5],
    });
  }
  cleared = false;
}
function glints(target) {
  if (motion.matches) return;
  const box = target.getBoundingClientRect();
  spray(box.left + box.width / 2, box.top + box.height / 2, 20, 96, 0);
}
function celebration(n) {
  if (motion.matches) {
    return;
  }
  const start = performance.now();
  launches = Array.from({ length: n }, (_, i) => ({
    at: start + i * 295,
    x: W * random(0.1, 0.9),
    y: H * random(0.1, 0.48),
    color: i % 5,
  }));
}
function midnightShow(manual) {
  window.cine?.hideStar();
  $("#lastStar").hidden = true;
  resetName();
  if (motion.matches) {
    if (manual && window.universeFX?.audible()) window.universeFX.rocket(0.5, true, "heart", 0.72);
    if (unlocked()) {
      revealName(0);
      $("#lastStar").hidden = false;
    }
    return;
  }
  clearSparks();
  const ready = window.film?.play(manual);
  if (!ready) celebration(10);
  if (unlocked()) revealName(10, ready ? 22100 : 3800);
  if (
    manual &&
    !ready &&
    (window.universeFX?.audible() ??
      (!music.paused && !music.muted && !document.hidden && $("#voice").paused))
  )
    firecrackers.play().catch(() => {});
}
$("#celebrate").onclick = () => {
  countDown();
  midnightShow(true);
};
function clearSparks() {
  window.film?.clear();
  stopFirecrackers();
  launches = [];
  sparks = [];
  fx?.clearRect(0, 0, W, H);
  cleared = true;
}
function drawFire(dt) {
  if (!launches.length && !sparks.length && cleared) return;
  fx.clearRect(0, 0, W, H);
  // A slow frame may skip a draw, but it must not delay every later burst.
  const now = performance.now();
  for (let i = launches.length - 1; i >= 0; i--) {
    let p = launches[i];
    if (now >= p.at) {
      spray(p.x, p.y, lightMode ? 54 : 94, Math.min(278, W * 0.38), p.color);
      launches.splice(i, 1);
    }
  }
  const drag = Math.exp(-1.34 * dt);
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.age += dt;
    if (s.age >= s.life) {
      sparks[i] = sparks[sparks.length - 1];
      sparks.pop();
      continue;
    }
    s.x += s.dx * dt;
    s.y += s.dy * dt;
    s.dx *= drag;
    s.dy = s.dy * drag + 95 * dt;
    fx.globalAlpha = Math.min(1, 2 * (1 - s.age / s.life));
    fx.drawImage(s.light, s.x - s.r / 2, s.y - s.r / 2, s.r, s.r);
    if (s.trail && (!lightMode || i % 2 === 0) && s.age < 0.88) {
      fx.globalAlpha *= 0.48;
      fx.drawImage(
        s.light,
        s.x - s.dx * 0.022 - s.r * 0.35,
        s.y - s.dy * 0.022 - s.r * 0.35,
        s.r * 0.7,
        s.r * 0.7,
      );
      fx.globalAlpha *= 0.55;
      fx.drawImage(
        s.light,
        s.x - s.dx * 0.045 - s.r * 0.25,
        s.y - s.dy * 0.045 - s.r * 0.25,
        s.r * 0.5,
        s.r * 0.5,
      );
    }
  }
  fx.globalAlpha = 1;
  cleared = !sparks.length && !launches.length;
}
// GSAP owns the clock. Shed decorative work before sacrificing input frames.
function frame(t, ms) {
  if (document.hidden || (wishPanel.open && !$("#wishEntry").hidden)) return;
  if (quality && ms > 0) {
    pressure = clamp(0, 60, pressure + (ms > 60 ? 6 : ms > 24 ? 3 : -1));
    if (pressure >= 54) {
      profile = profiles[--quality];
      lightMode = quality === 0;
      pressure = 0;
      size();
    }
  }
  try {
    window.film?.tick(performance.now());
  } catch {
    window.film?.clear();
  }
  window.cine?.update(t);
  if (t >= nextSky) {
    if (sky)
      try {
        drawSky(t);
      } catch {
        sky = null;
        night.hidden = true;
      }
    if (flies)
      try {
        drawFlies(t);
      } catch {
        flies = null;
      }
    nextSky = profile.skyHz === 60 ? t : t + 0.93 / profile.skyHz;
  }
  if (ripple && t >= nextRipple) {
    try {
      shimmer(t);
    } catch {
      ripple = null;
    }
    nextRipple = t + 0.93 / (lakeRipples.length ? Math.max(30, profile.lakeHz) : profile.lakeHz);
  }
  if (fx)
    try {
      drawFire(Math.min(ms, 50) * 0.001);
    } catch {
      fx = null;
      fire.hidden = true;
    }
}
document.addEventListener("visibilitychange", () => {
  for (const [index, tweens] of loops) {
    for (const tween of tweens) tween.paused(document.hidden || active !== index);
  }
  pressure = 0;
});
gsap.ticker.fps(60);
const mm = gsap.matchMedia();
mm.add("(prefers-reduced-motion: no-preference)", () => {
  gsap.ticker.add(frame);
  gsap
    .timeline({ defaults: { ease: "power3.out", duration: 0.86 } })
    .from(".hero", { opacity: 0.6, duration: 0.54 })
    .from(".planet", { scale: 0.78, rotation: -10, ease: spring, duration: 1.25 }, 0)
    .from(".hero-copy > *", { opacity: 0.4, y: 20, stagger: 0.095 }, 0.18)
    .from(".scroll > *", { opacity: 0 }, 0.78);
  const stopTravel = travel();
  const detach = animateOrb();
  animateInScene(0, ".scroll svg", {
    y: 5,
    duration: 1.35,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
  });
  const restoreChapters = chapterTransitions(false);
  animateInScene(2, ".stalk", {
    rotation: 3,
    duration: 2.8,
    ease: "sine.inOut",
    repeat: -1,
    yoyo: true,
    stagger: 0.38,
  });
  animateInScene(4, "#envelope", {
    y: -10,
    rotation: -3,
    ease: "sine.inOut",
    duration: 2.4,
    repeat: -1,
    yoyo: true,
  });
  return () => {
    detach();
    stopTravel();
    restoreChapters();
    loops.clear();
    gsap.ticker.remove(frame);
    clearSparks();
    stillSky();
  };
});
mm.add("(prefers-reduced-motion: reduce)", () => {
  stillSky();
  clearSparks();
  chapterTransitions(true);
  $("#celebrate").hidden = !unlocked();
  return () => {
    $("#celebrate").hidden = false;
  };
});
// Use the untransformed section under the viewport centre. A cached trigger can
// select the wrong chapter when the browser chrome or a wrapped note changes height.
function syncChapter() {
  const center = window.innerHeight / 2;
  const containsCenter = (scene) => {
    const { top, bottom } = scene.getBoundingClientRect();
    return top <= center && bottom > center;
  };
  if (containsCenter(scenes[active]) && links[active].hasAttribute("aria-current")) return;
  const current = scenes.findIndex(containsCenter);
  if (current >= 0) focusScene(current);
}
syncChapter();
window.addEventListener("scroll", syncChapter, { passive: true });
window.addEventListener("resize", syncChapter);
ScrollTrigger.addEventListener("refresh", syncChapter);

// Wrapped notes, web fonts and mobile resizes can move every chapter below them.
if (window.ResizeObserver) {
  let timer;
  const sizes = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => ScrollTrigger.refresh(), 100);
  });
  scenes.forEach((scene) => sizes.observe(scene));
}
// Jump between endpoints without traversing the intermediate scroll animations.
function jumpToScene(index) {
  const scene = scenes[index];
  const root = document.documentElement;
  const previous = root.style.scrollBehavior;
  root.style.scrollBehavior = "auto";
  try {
    try {
      history.replaceState(history.state, "", "#" + scene.id);
    } catch {
      // Embedded browsers can limit history writes. Scroll independently.
    }
    scene.focus({ preventScroll: true });
    window.scrollTo({ top: scene.offsetTop, left: 0, behavior: "instant" });
    ScrollTrigger.update();
    for (const trigger of ScrollTrigger.getAll()) {
      // Direct scrubs have already settled in update() and have no tween.
      if (typeof trigger.vars.scrub === "number") trigger.getTween()?.progress?.(1);
    }
    if (active !== index) focusScene(index);
  } finally {
    root.style.scrollBehavior = previous;
  }
}

function restartStory(event) {
  event.preventDefault();
  window.cine?.reset();
  window.universeFX?.stop("touch");
  if (previewing) {
    previewing = false;
    $("#previewTag").hidden = true;
    if (Date.now() < deadline) {
      stopVoice();
      const player = $("#voice");
      player.removeAttribute("src");
      player.load();
    }
    countDown();
  }
  resetName();
  resetEnvelope();
  clearSparks();
  clearTimeout(moonTimer);
  lakeRipples.length = 0;
  taps = 0;
  $("#moonKey").dataset.taps = 0;
  selectedStar = -1;
  found.clear();
  chart.classList.remove("complete");
  all(".lit", threads).forEach((path) => path.classList.remove("lit"));
  starButtons.forEach((b, i) => {
    b.classList.remove("selected", "found");
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", "Read star " + (i + 1));
    gsap.set($(".star-light", b), { z: depths[i], rotation: 0, overwrite: true });
  });
  thought.replaceChildren();
  $("#starCount").textContent = "0 of 5 found";
  $("#playHeart").hidden = true;
  $("#wish").replaceChildren();
  all(".flower").forEach((b) => b.setAttribute("aria-pressed", "false"));
  gsap.set(".corolla, .petal", { clearProps: "transform", overwrite: true });
  all(".butterfly").forEach((b) => b.remove());
  drag = null;
  photo = -1;
  choose(0);
  jumpToScene(0);
  // Re-measure after collapsing any longer captions, notes or game controls.
  ScrollTrigger.refresh();
  ScrollTrigger.getById("heroRetreat")?.animation.progress(0);
}
$(".replay").addEventListener("click", restartStory);

// Only the separate rehearsal link opts in. No clock change or stored preference.
async function openRehearsal() {
  const match = /^#rehearse-([a-f0-9]{32})$/.exec(location.hash);
  if (!match || !window.crypto?.subtle) return;
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(match[1]));
  const digest = Array.from(new Uint8Array(result), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  if (
    (digest !== "313ec4bec67747b3a6f04f91613b8af71f7dadc44294919f493c00f805c2201b" &&
      digest !== "4121a3f0e2cafc6a57a3607edf45a14a3fc91c7554b916595cf6c998096d9be7") ||
    location.hash !== match[0]
  )
    return;
  previewing = true;
  $("#previewTag").hidden = false;
  lastRemaining = null;
  countDown();
  ScrollTrigger.refresh();
  jumpToScene(5);
  midnightShow(false);
}
window.addEventListener("load", () => {
  ScrollTrigger.refresh();
  openRehearsal();
});

window.addEventListener("hashchange", openRehearsal);

;
// cinema.js
"use strict";
window.cine = (() => {
  const root = document.body,
    portrait = $(".orbit"),
    meteorKey = $("#meteor"),
    lastStar = $("#lastStar"),
    lantern = $("#pilgrim");
  let origin = null,
    held = 0,
    tx = 0,
    ty = 0,
    cycle = 0,
    caught = -1,
    nextSample = 0;
  function hideStar() {
    lastStar.hidden = true;
  }
  function endHold() {
    clearTimeout(held);
    if (origin?.dimmed) window.universeFX?.mix(active, false);
    origin = null;
  }
  function change(i) {
    root.dataset.scene = i;
    endHold();
    if (i !== 5) hideStar();
  }
  function reset() {
    endHold();
    hideStar();
    lantern.hidden = true;
    gsap.killTweensOf(lantern);
    for (const n of all(".grain,.threadheart")) {
      gsap.killTweensOf([n, ...all("*", n)]);
      n.remove();
    }
  }
  function heart(el) {
    if (el.querySelector(".threadheart")) return;
    const trail = document.createElement("span");
    trail.className = "threadheart";
    trail.setAttribute("aria-hidden", "true");
    trail.innerHTML =
      '<svg viewBox="0 0 330 240"><path pathLength="1" d="M165 228 C106 192 16 139 16 68 C16 -2 116 -8 165 42 C214 -8 314 -2 314 68 C314 139 224 192 165 228Z"/></svg>';
    el.append(trail);
    const path = $("path", trail);
    if (motion.matches) {
      setTimeout(() => trail.remove(), 1800);
      return;
    }
    const n = lightMode ? 14 : 34,
      length = path.getTotalLength();
    const points = Array.from({ length: n }, (_, i) => {
      const pt = path.getPointAtLength((length * i) / n),
        p = document.createElement("i");
      p.style.left = pt.x / 3.3 + "%";
      p.style.top = pt.y / 2.4 + "%";
      trail.append(p);
      return p;
    });
    gsap
      .timeline({ onComplete: () => trail.remove() })
      .fromTo(
        path,
        { strokeDasharray: 1, strokeDashoffset: 1 },
        { strokeDashoffset: 0, duration: 1.34, ease: "sine.inOut" },
        0,
      )
      .fromTo(
        points,
        { scale: 0, opacity: 0 },
        {
          opacity: 1,
          scale: () => random(0.45, 1.17),
          stagger: 1.25 / n,
          duration: 0.42,
          ease: spring,
        },
        0,
      )
      .to(path, { opacity: 0, duration: 0.94, ease: "sine.inOut" }, 1.58)
      .to(
        points,
        {
          x: () => random(-22, 22),
          y: () => random(-49, -7),
          opacity: 0,
          stagger: 0.41 / n,
          duration: 0.89,
          ease: "sine.in",
        },
        1.63,
      );
  }
  function hold() {
    heart(portrait);
    window.universeFX?.play("heart");
  }
  portrait.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    endHold();
    origin = { x: e.clientX, y: e.clientY };
    held = setTimeout(() => {
      if (origin) {
        origin.dimmed = true;
        window.universeFX?.mix(0, true);
        hold();
      }
    }, 560);
  });
  portrait.addEventListener("pointermove", (e) => {
    if (origin && Math.hypot(origin.x - e.clientX, origin.y - e.clientY) > 12) endHold();
  });
  for (const event of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(event, endHold);
  portrait.addEventListener("keydown", (e) => {
    if (["Enter", " "].includes(e.key) && !e.repeat) {
      e.preventDefault();
      hold();
    }
  });
  function release() {
    lantern.hidden = false;
    if (!motion.matches)
      gsap.fromTo(
        lantern,
        { x: "-13vw", y: "54vh", scale: 2.2, opacity: 0 },
        { x: 0, y: 0, scale: 1, opacity: 1, duration: 3.5, ease: "power2.out", overwrite: true },
      );
  }
  function bloom(head) {
    if (motion.matches) return;
    const pollen = Array.from({ length: lightMode ? 7 : 18 }, () => {
      const p = document.createElement("span");
      p.className = "grain";
      p.setAttribute("aria-hidden", "true");
      head.append(p);
      return p;
    });
    gsap.fromTo(
      pollen,
      { opacity: 1, scale: () => random(0.37, 1.03) },
      {
        opacity: 0,
        y: () => random(-128, -36),
        x: () => random(-54, 54),
        stagger: 0.028,
        duration: 1.85,
        ease: "power2.out",
        onComplete: () => pollen.forEach((p) => p.remove()),
      },
    );
  }
  function meteor(t) {
    cycle = Math.floor(t / 10.7);
    const u = ((t % 10.7) - 2.6) / 2.65;
    if (
      u <= 0 ||
      u >= 1 ||
      motion.matches ||
      window.film?.running ||
      document.hidden ||
      caught === cycle
    ) {
      meteorKey.hidden = true;
      return;
    }
    const phase = 1 - (1 - u) ** 1.72,
      dist = Math.min(W * 0.48, H * 0.66) * phase,
      dir = cycle % 2 ? 1 : -1;
    const x = W * (dir > 0 ? 0.12 : 0.88) + dir * dist,
      y = H * (0.08 + 0.024 * (cycle % 3)) + dist * 0.43;
    tx = (x - W / 2) * view.stars + W * (0.5 + view.starX / 100);
    ty = (y - H * 0.831) * view.stars + H * 0.831;
    if (ty < 83 || ty > H * 0.72 || tx < 22 || tx > W - 25) {
      meteorKey.hidden = true;
      return;
    }
    meteorKey.hidden = false;
    meteorKey.style.transform = "translate3d(" + (tx - 24) + "px," + (ty - 24) + "px,0)";
  }
  function secret(title, words) {
    if ($("dialog[open]")) return;
    $("#skySecret").textContent = title;
    $("#starWords").textContent = words;
    $("#starlight").showModal();
    window.universeFX?.play("secret");
  }
  meteorKey.onclick = () => {
    caught = cycle;
    meteorKey.hidden = true;
    secret("You caught one", "Out of all the stars here, you still managed to catch my attention.");
  };
  document.addEventListener("click", (e) => {
    if (
      !meteorKey.hidden &&
      !e.target.closest("button,a,dialog,input,textarea,.deck") &&
      Math.hypot(e.clientX - tx, e.clientY - ty) < 39
    )
      meteorKey.click();
  });
  lastStar.onclick = () =>
    secret(
      "One last little star",
      "And if you’re wondering why I made all this… I just wanted to be one of the reasons you smiled today.",
    );
  const voice = $("#voice"),
    wave = document.createElement("span");
  wave.className = "voiceLight";
  wave.setAttribute("aria-hidden", "true");
  const bars = Array.from({ length: 11 }, () => wave.appendChild(document.createElement("i")));
  voice.addEventListener("play", () => $("#hear").append(wave));
  voice.addEventListener("pause", () => {
    wave.remove();
    $("#midnight").style.removeProperty("--pulse");
  });
  function update(t) {
    if (active !== 5 || voice.paused || motion.matches || t < nextSample) return;
    nextSample = t + 0.05;
    const level = Math.min(1, (window.universeFX?.amplitude() || 0) * 3);
    $("#midnight").style.setProperty("--pulse", level);
    bars.forEach(
      (p, i) =>
        (p.style.transform =
          "scaleY(" + (0.12 + level * (0.64 + 0.36 * Math.sin(i * 21 + t * 8))) + ")"),
    );
  }
  const visitor = document.createElement("div");
  visitor.className = "visitor butterfly";
  visitor.setAttribute("aria-hidden", "true");
  visitor.innerHTML = "<i></i><i></i>";
  root.append(visitor);
  const match = gsap.matchMedia();
  const dustTrail = document.createElement("div");
  dustTrail.className = "passage";
  dustTrail.setAttribute("aria-hidden", "true");
  root.append(dustTrail);
  const motes = Array.from({ length: 26 }, () => {
    const p = document.createElement("i");
    dustTrail.append(p);
    return p;
  });
  match.add("(prefers-reduced-motion: no-preference)", () => {
    gsap.to(".cirrus", {
      xPercent: -9,
      yPercent: -8,
      ease: "sine.inOut",
      scrollTrigger: { trigger: "main", start: "top top", end: "bottom bottom", scrub: 0.4 },
    });
    gsap.to(".moonDisc", {
      yPercent: 54,
      xPercent: 22,
      ease: "sine.inOut",
      scrollTrigger: { trigger: "main", start: "top top", end: "bottom bottom", scrub: 0.45 },
    });
    const falling = gsap.timeline({
      scrollTrigger: { trigger: "#garden", start: "top 96%", end: "top 16%", scrub: 0.16 },
    });
    falling
      .fromTo(
        motes,
        {
          opacity: 0,
          x: () => random(-0.4, 0.4) * W,
          y: () => random(-0.32, 0.05) * H,
          scale: 0.25,
        },
        { y: "+=96", scale: 1, opacity: 0.8, stagger: 0.019, duration: 0.5, ease: "sine.out" },
      )
      .to(motes, { opacity: 0, y: "+=83", stagger: 0.018, duration: 0.4, ease: "sine.in" });
    gsap.fromTo(
      ".deck",
      { xPercent: 0, rotateZ: 0 },
      {
        xPercent: -7,
        rotateZ: -4,
        scrollTrigger: { trigger: "#letter", start: "top 90%", end: "top 55%", scrub: 0.18 },
        ease: "power2.inOut",
      },
    );
    gsap.fromTo(
      "#letter .content",
      { xPercent: 3 },
      {
        xPercent: 0,
        scrollTrigger: { trigger: "#letter", start: "top 80%", end: "top 24%", scrub: 0.2 },
        ease: "sine.inOut",
      },
    );
    const ascending = gsap.timeline({
      scrollTrigger: { trigger: "#midnight", start: "top 96%", end: "top 4%", scrub: 0.14 },
    });
    ascending
      .fromTo(
        motes,
        {
          opacity: 0,
          x: () => random(-0.41, 0.41) * W,
          y: () => random(-0.04, 0.35) * H,
          scale: 0.43,
        },
        {
          y: "-=74",
          scale: 1,
          opacity: 0.74,
          stagger: 0.014,
          duration: 0.36,
          ease: "sine.out",
          immediateRender: false,
        },
      )
      .to(motes, { opacity: 0, y: "-=150", stagger: 0.02, duration: 0.72, ease: "sine.inOut" });
    const flight = gsap.timeline({
      scrollTrigger: {
        trigger: "#garden",
        start: "center center",
        endTrigger: "#letter",
        end: "center center",
        scrub: 0.22,
        invalidateOnRefresh: true,
      },
    });
    flight
      .fromTo(
        visitor,
        { x: () => W * 0.41, y: () => H * 0.51, opacity: 0, scale: 0.7 },
        {
          x: () => W * 0.79,
          y: () => H * 0.23,
          rotation: 25,
          opacity: 0.9,
          duration: 0.5,
          ease: "sine.out",
        },
      )
      .to(visitor, {
        x: () => W * 0.92,
        y: () => H * 0.13,
        scale: 1.55,
        rotation: -19,
        duration: 0.4,
        ease: "sine.inOut",
      })
      .to(visitor, {
        x: () => W * 0.08,
        y: () => H * 0.19,
        scale: 1.16,
        rotation: -26,
        duration: 1.25,
        ease: "sine.inOut",
      })
      .to(visitor, {
        x: () => W * 0.46,
        y: () => H * 0.46,
        rotation: 11,
        scale: 0.64,
        duration: 0.75,
        ease: "sine.inOut",
      })
      .to(visitor, { opacity: 0, duration: 0.18, ease: "sine.in" }, "-=.2");
  });
  change(active);
  return { heart, change, release, bloom, reset, hideStar, meteor, update };
})();
try {
  window.film = window.createFinale?.($("#rockets"));
} catch {
  window.film = null;
}
