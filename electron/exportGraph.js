// Turns a project timeline into FFmpeg commands.
//
// Long timelines (for example after dead space removal) can hold hundreds of clips. Opening
// every clip as an FFmpeg input at once would use huge amounts of memory, so the timeline is
// rendered in chunks: each chunk only opens the clips it touches. Video chunks are encoded with
// identical settings and joined without re-encoding; audio chunks are plain WAV so the join is
// gapless. The same layout math is used by the live preview (src/lib/compose.ts).

const EPS = 1e-6;
const MAX_INPUTS_PER_CHUNK = 24;
const MAX_CHUNK_SECONDS = 300;

const { hasRamp, clipDuration, clipEnd, srcAt, reshaped } = require('./speed');
const { buildTextAss } = require('./ass');
const loop = require('./loop');

/**
 * Turn transitions into export layers: the two clips are shortened so they stop at the
 * transition, and a transition layer covers it, holding both clips extended into the overlap.
 * Mirrors transitionWindows in src/lib/transitions.ts.
 */
function expandTransitions(project) {
  const tol = 0.5 / project.fps;
  const clips = project.clips.map((c) => ({ ...c }));
  const extra = [];
  for (const b of clips) {
    if (!b.transition || b.effect) continue;
    const a = clips.find((o) => o.id !== b.id && o.trackId === b.trackId && !o.effect && Math.abs(clipEnd(o) - b.start) <= tol);
    if (!a) continue;
    const d = Math.min(b.transition.duration, Math.max(0.1, Math.min(clipDuration(a), clipDuration(b))));
    const t0 = b.start - d / 2;
    const t1 = b.start + d / 2;
    const aExt = { ...reshaped(a, t0, t1), fadeIn: 0, fadeOut: 0, transition: undefined };
    const bExt = { ...reshaped(b, t0, t1), fadeIn: 0, fadeOut: 0, transition: undefined };
    Object.assign(a, reshaped(a, a.start, t0));
    a.fadeOut = Math.min(a.fadeOut, clipDuration(a));
    Object.assign(b, reshaped(b, t1, clipEnd(b)));
    b.fadeIn = 0;
    extra.push({ id: `xf_${b.id}`, mediaId: '', trackId: b.trackId, start: t0, in: 0, out: d, volume: 0, xfade: { type: b.transition.type, d, a: aExt, b: bExt } });
  }
  return { ...project, clips: [...clips, ...extra] };
}
const num = (n) => (Math.round(n * 1e6) / 1e6).toString();
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

function audibleTrackIds(project) {
  const anySolo = project.tracks.some((t) => t.solo);
  return new Set(project.tracks.filter((t) => !t.muted && (!anySolo || t.solo)).map((t) => t.id));
}

/** Clips that end up in the export, with their media attached and draw order set. */
function exportClips(project) {
  const media = new Map(project.media.map((m) => [m.id, m]));
  const videoTracks = project.tracks.filter((t) => t.kind === 'video');
  const audible = audibleTrackIds(project);
  const video = [];
  const audio = [];
  videoTracks.forEach((t, i) => {
    if (t.hidden) return;
    const layer = videoTracks.length - 1 - i; // bottom video track draws first
    for (const c of project.clips) {
      if (c.trackId !== t.id) continue;
      if (c.effect || c.xfade || c.text) {
        video.push({ clip: c, media: null, layer });
        continue;
      }
      const m = media.get(c.mediaId);
      if (m && m.hasVideo && !m.missing) video.push({ clip: c, media: m, layer });
    }
  });
  for (const t of project.tracks.filter((t) => t.kind === 'audio')) {
    if (!audible.has(t.id)) continue;
    for (const c of project.clips) {
      const m = media.get(c.mediaId);
      if (c.trackId === t.id && m && m.hasAudio && !m.missing && !hasRamp(c) && (c.volume > 0 || kfs(c, 'volume'))) audio.push({ clip: c, media: m });
    }
  }
  return { video, audio };
}

/** Split [start, end) into chunks on frame boundaries, each touching only a limited number of clips. */
function planChunks(project, start, end, maxInputs = MAX_INPUTS_PER_CHUNK) {
  project = expandTransitions(project);
  const fps = project.fps;
  const toFrame = (t) => Math.round(t * fps) / fps;
  start = toFrame(start);
  end = toFrame(end);
  const { video, audio } = exportClips(project);
  const all = [...video, ...audio].map((e) => e.clip);
  const cuts = new Set([start, end]);
  for (const c of all) {
    for (const t of [c.start, clipEnd(c)]) {
      const f = toFrame(t);
      if (f > start && f < end) cuts.add(f);
    }
  }
  // a transition is rendered in one piece: no chunk edge inside it
  const windows = all.filter((c) => c.xfade).map((c) => [c.start, clipEnd(c)]);
  const inside = (t) => windows.some(([a, b]) => t > a + EPS && t < b - EPS);
  const points = [...cuts].filter((t) => !inside(t)).sort((a, b) => a - b);
  const touching = (s, e) => all.filter((c) => c.start < e - EPS && clipEnd(c) > s + EPS).length;
  const chunks = [];
  let i = 0;
  while (i < points.length - 1) {
    let j = i + 1;
    while (
      j + 1 < points.length &&
      points[j + 1] - points[i] <= MAX_CHUNK_SECONDS &&
      touching(points[i], points[j + 1]) <= maxInputs
    ) j++;
    chunks.push({ start: points[i], end: points[j] });
    i = j;
  }
  // Very long single stretches still get split so progress and memory stay reasonable.
  const out = [];
  for (const ch of chunks) {
    let s = ch.start;
    while (ch.end - s > MAX_CHUNK_SECONDS + EPS && !inside(toFrame(s + MAX_CHUNK_SECONDS))) {
      const e = toFrame(s + MAX_CHUNK_SECONDS);
      out.push({ start: s, end: e });
      s = e;
    }
    out.push({ start: s, end: ch.end });
  }
  return out.filter((c) => c.end - c.start > EPS);
}

/**
 * How much of a clip a chunk needs. lead is extra footage read before the chunk start so a
 * fade that began in the previous chunk continues correctly.
 */
function clipWindow(c, chunk) {
  const dur = clipDuration(c);
  const skip = Math.max(0, chunk.start - c.start);
  const len = Math.min(clipEnd(c), chunk.end) - Math.max(c.start, chunk.start);
  let lead = 0;
  if (c.fadeIn > 0 && skip > 0 && skip < c.fadeIn) lead = skip;
  if (c.fadeOut > 0 && skip > dur - c.fadeOut) lead = Math.max(lead, Math.min(skip, skip - (dur - c.fadeOut)));
  const fadeInSt = skip < c.fadeIn ? lead - skip : null; // 0 when used
  const fadeOutSt = c.fadeOut > 0 ? dur - c.fadeOut - skip + lead : null;
  const tStart = c.start + skip - lead; // timeline time of the first frame read
  let seek = srcAt(c, tStart);
  let padStart = 0;
  if (seek < 0) {
    // a transition reaches before the start of the footage: hold the first frame
    padStart = -seek / (c.speed || 1);
    seek = 0;
  }
  return {
    seek,
    padStart,
    read: Math.max(0.001, srcAt(c, c.start + skip + len) - seek), // source seconds to read
    tStart,
    tLen: len + lead, // timeline seconds of the stream after speed is applied
    len,
    lead,
    offset: Math.max(0, c.start - chunk.start),
    fadeIn: fadeInSt != null && c.fadeIn > 0 ? { st: Math.max(0, fadeInSt), d: c.fadeIn } : null,
    fadeOut: fadeOutSt != null && fadeOutSt < len + lead ? { st: Math.max(0, fadeOutSt), d: c.fadeOut } : null,
  };
}

function encoderArgs(opts, fps) {
  const q = { high: 18, medium: 23, small: 28 }[opts.quality || 'high'];
  const gop = ['-g', String(Math.round(fps * 2))];
  if (opts.encoder === 'gpu') {
    const codec = opts.codec === 'h265' ? 'hevc_nvenc' : 'h264_nvenc';
    const rate = opts.bitrate ? ['-b:v', `${opts.bitrate}k`, '-maxrate', `${Math.round(opts.bitrate * 1.5)}k`, '-bufsize', `${opts.bitrate * 2}k`] : ['-rc', 'vbr', '-cq', String(q + 1), '-b:v', '0'];
    return ['-c:v', codec, '-preset', 'p5', ...rate, ...gop, '-pix_fmt', 'yuv420p', ...(opts.codec === 'h265' ? ['-tag:v', 'hvc1'] : [])];
  }
  if (opts.codec === 'h265') {
    const rate = opts.bitrate ? ['-b:v', `${opts.bitrate}k`] : ['-crf', String(q + 4)];
    return ['-c:v', 'libx265', '-preset', 'medium', ...rate, ...gop, '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1'];
  }
  const rate = opts.bitrate ? ['-b:v', `${opts.bitrate}k`, '-maxrate', `${Math.round(opts.bitrate * 1.5)}k`, '-bufsize', `${opts.bitrate * 2}k`] : ['-crf', String(q)];
  return ['-c:v', 'libx264', '-preset', opts.speed || 'medium', ...rate, ...gop, '-pix_fmt', 'yuv420p'];
}

// ---------- keyframes as FFmpeg expressions (same curves as src/model/anim.ts) ----------

const kfs = (c, prop) => (c.keyframes && c.keyframes[prop] && c.keyframes[prop].length ? c.keyframes[prop] : null);
const isAnimated = (c, props) => props.some((p) => kfs(c, p));

/** Expression for a property, where T is an expression for the source time. */
function kfExpr(c, prop, T) {
  const list = kfs(c, prop);
  if (!list) return num(c[prop]);
  let expr = num(list[list.length - 1].v);
  for (let i = list.length - 2; i >= 0; i--) {
    const k = list[i];
    const n = list[i + 1];
    const d = Math.max(1e-6, n.t - k.t);
    const p = `((${T}-${num(k.t)})/${num(d)})`;
    const e = k.ease === 'hold' ? '0' : k.ease === 'linear' ? p : `(${p}*${p}*(3-2*${p}))`;
    expr = `if(lt(${T},${num(n.t)}),${num(k.v)}+${num(n.v - k.v)}*${e},${expr})`;
  }
  return `if(lt(${T},${num(list[0].t)}),${num(list[0].v)},${expr})`;
}

/** Sampled values of a property (for sendcmd), at most `rate` per second. */
function kfSamples(c, prop, win, rate) {
  const list = kfs(c, prop);
  const at = (src) => {
    if (src <= list[0].t) return list[0].v;
    const last = list[list.length - 1];
    if (src >= last.t) return last.v;
    for (let i = 0; i < list.length - 1; i++) {
      const k = list[i];
      const n = list[i + 1];
      if (src < n.t) {
        const p = (src - k.t) / Math.max(1e-9, n.t - k.t);
        const e = k.ease === 'hold' ? 0 : k.ease === 'linear' ? p : p * p * (3 - 2 * p);
        return k.v + (n.v - k.v) * e;
      }
    }
    return last.v;
  };
  const out = [];
  let prev = null;
  for (let x = 0; x <= win.tLen + 1e-9; x += 1 / rate) {
    const v = Math.round(at(srcAt(c, win.tStart + x)) * 1000) / 1000;
    if (v !== prev) out.push([x, v]);
    prev = v;
  }
  return out;
}

/** Piecewise linear expression of f(x) for x in [0, span], sampled n times. */
function piecewise(f, span, xVar, n = 48) {
  const xs = Array.from({ length: n + 1 }, (_, i) => (span * i) / n);
  const ys = xs.map(f);
  let expr = num(ys[n]);
  for (let i = n - 1; i >= 0; i--) {
    const slope = (ys[i + 1] - ys[i]) / Math.max(1e-9, xs[i + 1] - xs[i]);
    expr = `if(lt(${xVar},${num(xs[i + 1])}),${num(ys[i])}+${num(slope)}*(${xVar}-${num(xs[i])}),${expr})`;
  }
  return expr;
}

/** Expression for the source time, given x = seconds since the stream start on the timeline. */
function srcExpr(c, win, xVar) {
  if (!hasRamp(c)) return `(${num(win.seek)}+(${xVar})*${num(c.speed || 1)})`;
  return `(${piecewise((x) => srcAt(c, win.tStart + x), win.tLen, xVar)})`;
}

/** Filter that plays the footage at the clip's speed (stream times become timeline times). */
function speedFilter(c, win) {
  if (hasRamp(c)) {
    // invert source time -> timeline time by sampling
    const n = 64;
    const ts = Array.from({ length: n + 1 }, (_, i) => (win.tLen * i) / n);
    const ss = ts.map((t) => srcAt(c, win.tStart + t) - win.seek);
    let expr = num(ts[n]);
    for (let i = n - 1; i >= 0; i--) {
      const slope = (ts[i + 1] - ts[i]) / Math.max(1e-9, ss[i + 1] - ss[i]);
      expr = `if(lt(T,${num(ss[i + 1])}),${num(ts[i])}+${num(slope)}*(T-${num(ss[i])}),${expr})`;
    }
    return `setpts='(${expr})/TB'`;
  }
  const sp = c.speed || 1;
  return Math.abs(sp - 1) > 1e-6 ? `setpts=PTS/${num(sp)}` : null;
}

/** atempo filters for a constant speed (each step must stay within 0.5 to 100). */
function atempo(speed) {
  const out = [];
  let s = speed;
  while (s < 0.5) {
    out.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${num(s)}`);
  return out;
}

// ---------- one video layer ----------

// ---------- looks and effects (numbers come from src/lib/look.ts via the renderer) ----------

const hashExpr = (n) => `(sin(${n}*12.9898)*43758.5453-floor(sin(${n}*12.9898)*43758.5453))`;
const hash01 = (n) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/** Shake and glitch offsets as expressions (fractions of the frame) of clip time T. Mirrors motionFx. */
function motionExpr(fx, T) {
  const shake = (fx && fx.shake) || 0;
  const glitch = (fx && fx.glitch) || 0;
  let dx = '0';
  let dy = '0';
  if (shake > 0) {
    const a = num(0.02 * shake);
    dx = `(${a}*(sin(${T}*13.1)+0.6*sin(${T}*29.7+1.3))/1.6)`;
    dy = `(${a}*(sin(${T}*11.3+0.7)+0.6*sin(${T}*23.9+2.1))/1.6)`;
  }
  if (glitch > 0) {
    const r = hashExpr(`floor(${T}*10)`);
    dx = `(${dx}+if(gt(${r},0.7),(${r}-0.85)*${num(0.12 * glitch)},0))`;
  }
  return { dx, dy, zoom: 1 + 0.05 * shake, moving: shake > 0 || glitch > 0 };
}

/** Picture filters: look, VHS, glitch color split, vignette. Applied before scaling and moving. */
function pictureFx(c, H, win, fps) {
  const out = [];
  // the clip's LUT comes first, like a camera LUT, then the color settings on top
  if (c._lutFile) out.push(`lut3d=file=${c._lutFile}:interp=trilinear`);
  const lm = c._look;
  if (lm) {
    if (Math.abs(lm.contrast - 1) > 1e-3) {
      const e = `clip((val-128)*${num(lm.contrast)}+128,0,255)`;
      out.push(`lutrgb=r='${e}':g='${e}':b='${e}'`);
    }
    const m = lm.matrix;
    out.push(`colorchannelmixer=rr=${m[0]}:rg=${m[1]}:rb=${m[2]}:gr=${m[3]}:gg=${m[4]}:gb=${m[5]}:br=${m[6]}:bg=${m[7]}:bb=${m[8]}`);
  }
  const fx = c.fx || {};
  const vhs = fx.vhs || 0;
  const glitch = fx.glitch || 0;
  const scale = H / 1080;
  if (glitch > 0) {
    // color split that jumps every tenth of a second (same random numbers as the preview)
    const T0 = win.tStart - c.start;
    const cmds = [];
    for (let i = Math.floor(T0 * 10); i <= Math.ceil((T0 + win.tLen) * 10); i++) {
      const r = hash01(i + 7);
      const px = Math.round((vhs * 5 + (r > 0.6 ? glitch * 18 * r : 0)) * scale);
      const at = Math.max(0, i / 10 - T0);
      cmds.push(`${num(at)} rgbashift@g rh ${-px}, rgbashift@g bh ${px}`);
    }
    out.push(`sendcmd=c='${cmds.join(';')}'`, 'rgbashift@g=rh=0:bh=0:edge=smear');
  } else if (vhs > 0) {
    const px = Math.max(1, Math.round(vhs * 5 * scale));
    out.push(`rgbashift=rh=${-px}:bh=${px}:edge=smear`);
  }
  if (vhs > 0) {
    const step = Math.max(2, Math.round(4 * scale));
    out.push(`noise=alls=${Math.round(25 * vhs)}:allf=t+u`, `drawgrid=w=iw:h=${step * 2}:t=${step}:c=black@${num(0.25 * vhs)}`);
  }
  if ((fx.vignette || 0) > 0) out.push(`vignette=angle=${num(0.25 + 0.6 * fx.vignette)}`);
  if (out.length) out.push('format=rgba');
  return out;
}

/** Picture size of a clip at a given scale, using the media's probed size. */
function pictureSize(c, m, W, H, scale) {
  const sw = m.width || W;
  const sh = m.height || H;
  const k = c.frame === 'fill' ? Math.max((W * scale) / sw, (H * scale) / sh) : Math.min((W * scale) / sw, (H * scale) / sh);
  return { w: even(sw * k), h: even(sh * k) };
}

/**
 * Filters that turn decoded frames (label src) into the clip's picture, scaled, rotated and
 * placed. Returns the overlay position for it. Animated clips are drawn on a fixed canvas and
 * moved with a perspective transform each frame, because FFmpeg can't change a picture's size
 * mid stream.
 */
function transformLayer(c, m, W, H, src, out, win, fps, maskLabel) {
  const X0 = num((c.x || 0) * W);
  const Y0 = num((c.y || 0) * H);
  const fx = pictureFx(c, H, win, fps);
  // picture first (look, effects, mask), then size and position
  const picture = (w, h) => {
    const parts = [`[${src}]scale=${w}:${h},setsar=1,format=rgba${fx.length ? ',' + fx.join(',') : ''}[${out}_p]`];
    if (maskLabel) {
      parts.push(`[${maskLabel}]scale=${w}:${h},format=gray[${out}_mk]`, `[${out}_p][${out}_mk]alphamerge[${out}_pm]`);
      return { parts, label: `${out}_pm` };
    }
    return { parts, label: `${out}_p` };
  };
  if (!isAnimated(c, ['scale', 'x', 'y', 'rotation']) && !c.loop) {
    // clip time in the overlay is chunk time minus where the clip starts in the chunk
    const motion = { zoom: 1 + 0.05 * ((c.fx && c.fx.shake) || 0) };
    const { w, h } = pictureSize(c, m, W, H, (c.scale || 1) * motion.zoom);
    const pic = picture(w, h);
    const chain = [];
    if (c.rotation) {
      const a = `${num(c.rotation)}*PI/180`;
      chain.push(`rotate=${a}:ow=rotw(${a}):oh=roth(${a}):c=none`);
    }
    const parts = [...pic.parts, `[${pic.label}]${chain.length ? chain.join(',') : 'null'}[${out}]`];
    const T = `(t-${num(win.offset)}+${num(Math.max(0, win.tStart + win.lead - c.start))})`;
    const mo = motionExpr(c.fx, T);
    return {
      parts,
      x: mo.moving ? `'(W-w)/2+${X0}+${mo.dx}*${W}'` : `(W-w)/2+${X0}`,
      y: mo.moving ? `'(H-h)/2+${Y0}+${mo.dy}*${H}'` : `(H-h)/2+${Y0}`,
    };
  }
  const values = (p) => [c[p], ...((kfs(c, p) || []).map((k) => k.v))];
  const lp = loop.expr(c.loop, `(${num(win.tStart - c.start)}+in/${fps})`);
  const sBase = Math.min(4, Math.max(1, ...values('scale').map((v) => v * lp.maxScale)));
  const { w, h } = pictureSize(c, m, W, H, sBase);
  // The transform repeats the outermost pixels into empty space, so keep a transparent border.
  const cw = even(Math.max(W, w) + 8);
  const ch = even(Math.max(H, h) + 8);
  const T = srcExpr(c, win, `in/${fps}`);
  const mo = motionExpr(c.fx, `(${num(win.tStart - c.start)}+in/${fps})`);
  const S = `((${kfExpr(c, 'scale', T)})*${num(mo.zoom)}*${lp.scale}/${num(sBase)})`;
  const A = `((${kfExpr(c, 'rotation', T)}+${lp.rot})*PI/180)`;
  const cx = `(${cw / 2}+(${kfExpr(c, 'x', T)}+${mo.dx}+${lp.dx})*${W})`;
  const cy = `(${ch / 2}+(${kfExpr(c, 'y', T)}+${mo.dy}+${lp.dy})*${H})`;
  const corner = (sx, sy) => {
    const dx = `(${sx * (cw / 2)}*${S})`;
    const dy = `(${sy * (ch / 2)}*${S})`;
    return [`${cx}+${dx}*cos(${A})-${dy}*sin(${A})`, `${cy}+${dx}*sin(${A})+${dy}*cos(${A})`];
  };
  const [x0, y0] = corner(-1, -1);
  const [x1, y1] = corner(1, -1);
  const [x2, y2] = corner(-1, 1);
  const [x3, y3] = corner(1, 1);
  const persp = `perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y1}':x2='${x2}':y2='${y2}':x3='${x3}':y3='${y3}':sense=destination:eval=frame`;
  const pic = picture(w, h);
  return {
    parts: [...pic.parts, `[${pic.label}]pad=${cw}:${ch}:${(cw - w) / 2}:${(ch - h) / 2}:color=black@0,${persp}[${out}]`],
    x: String((W - cw) / 2),
    y: String((H - ch) / 2),
  };
}

/** FFmpeg filters that place one video clip in the frame (mirrors src/lib/compose.ts). */
function layerFilters(c, m, W, H, inLabel, outLabel, win, fps, maskLabel) {
  const parts = [];
  const pre = [`setpts=PTS-STARTPTS`, speedFilter(c, win), `fps=${fps}`, win.padStart > 0 ? `tpad=start_mode=clone:start_duration=${num(win.padStart)}` : null].filter(Boolean);
  if (c.mirror) pre.push('hflip');
  const post = ['format=rgba'];
  if (kfs(c, 'opacity')) {
    const samples = kfSamples(c, 'opacity', win, Math.min(fps, 30));
    const cmds = samples.map(([t, v]) => `${num(t)} colorchannelmixer@op aa ${num(Math.max(0, Math.min(1, v)))}`).join(';');
    post.push(`sendcmd=c='${cmds}'`, `colorchannelmixer@op=aa=${num(Math.max(0, Math.min(1, samples[0] ? samples[0][1] : c.opacity)))}`);
  } else if (c.opacity != null && c.opacity < 1) post.push(`colorchannelmixer=aa=${num(Math.max(0, c.opacity))}`);
  if (c.fx && c.fx.blur > 0) post.push(`gblur=sigma=${num(c.fx.blur * 20 * (H / 1080))}`);
  if (win.fadeIn) post.push(`fade=t=in:st=${num(win.fadeIn.st)}:d=${num(win.fadeIn.d)}:alpha=1`);
  if (win.fadeOut) post.push(`fade=t=out:st=${num(win.fadeOut.st)}:d=${num(win.fadeOut.d)}:alpha=1`);
  if (win.lead > 0) post.push(`trim=start=${num(win.lead)}`, 'setpts=PTS-STARTPTS');
  post.push(`setpts=PTS+${num(win.offset)}/TB`);

  if (c.frame === 'blur' && m.width && m.height) {
    // Blurred copy fills the frame; the picture itself moves, scales and rotates on top.
    const sigma = num(Math.max(1, (c.blurAmount || 30) * (H / 1080)));
    const fg = `${outLabel}_fg`;
    const bg = `${outLabel}_bg`;
    parts.push(`[${inLabel}]${pre.join(',')},split=2[${fg}0][${bg}0]`);
    const bgLook = c._look || c._lutFile ? pictureFx({ _look: c._look, _lutFile: c._lutFile }, H, win, fps) : [];
    parts.push(`[${bg}0]scale=w=${even(W)}:h=${even(H)}:force_original_aspect_ratio=increase,crop=${even(W)}:${even(H)},${bgLook.length ? bgLook.join(',') + ',' : ''}gblur=sigma=${sigma},setsar=1,format=rgba[${bg}]`);
    const t = transformLayer({ ...c, frame: 'fit' }, m, W, H, `${fg}0`, fg, win, fps, maskLabel);
    parts.push(...t.parts);
    parts.push(`[${bg}][${fg}]overlay=x=${t.x}:y=${t.y}:format=auto,${post.join(',')}[${outLabel}]`);
    return { parts, x: '0', y: '0' };
  }
  parts.push(`[${inLabel}]${pre.join(',')}[${outLabel}_pre]`);
  const t = transformLayer(c, m, W, H, `${outLabel}_pre`, `${outLabel}_t`, win, fps, maskLabel);
  parts.push(...t.parts);
  parts.push(`[${outLabel}_t]${post.join(',')}[${outLabel}]`);
  return { parts, x: t.x, y: t.y };
}

/**
 * A blur box: cut its area out of everything drawn so far, blur or pixelate it, and put it
 * back. Its position can be keyframed so it follows something moving.
 */
function effectFilters(c, W, H, chunk, base, out, fps) {
  const e = c.effect;
  const rw = even(Math.max(4, Math.min(W, e.w * W)));
  const rh = even(Math.max(4, Math.min(H, e.h * H)));
  const start = c.start - chunk.start; // chunk time where the box appears
  const end = start + clipDuration(c);
  const T = `(${num(c.in - start)}+t)`; // source time of the box
  const X = `clip(${W / 2}+(${kfExpr(c, 'x', T)})*${W}-${rw / 2},0,${W - rw})`;
  const Y = `clip(${H / 2}+(${kfExpr(c, 'y', T)})*${H}-${rh / 2},0,${H - rh})`;
  const fx = [];
  if (e.type === 'pixelate') {
    const block = Math.max(2, Math.round(e.amount * (H / 1080)));
    fx.push(`scale=${Math.max(1, Math.round(rw / block))}:${Math.max(1, Math.round(rh / block))}:flags=area`, `scale=${rw}:${rh}:flags=neighbor`);
  } else {
    fx.push(`gblur=sigma=${num(Math.max(1, e.amount * (H / 1080)))}`);
  }
  fx.push('format=rgba');
  if (e.shape === 'ellipse') fx.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(pow((X-W/2)/(W/2),2)+pow((Y-H/2)/(H/2),2),1)'`);
  return [
    `[${base}]split=2[${out}_a][${out}_b]`,
    `[${out}_b]crop=w=${rw}:h=${rh}:x='${X}':y='${Y}',${fx.join(',')}[${out}_r]`,
    `[${out}_a][${out}_r]overlay=x='${X}':y='${Y}':format=auto:enable='between(t,${num(start)},${num(end - 1 / fps / 2)})'[${out}]`,
  ];
}

/** Arguments for rendering the video of one chunk (no audio). */
const BLEND = { multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', difference: 'difference', add: 'addition' };

function videoChunkArgs(project, chunk, outFile, opts) {
  project = expandTransitions(project);
  const W = even(project.width);
  const H = even(project.height);
  const fps = project.fps;
  const len = chunk.end - chunk.start;
  const { video } = exportClips(project);
  const layers = video
    .filter(({ clip }) => clip.start < chunk.end - EPS && clipEnd(clip) > chunk.start + EPS)
    .sort((a, b) => a.layer - b.layer);
  const args = ['-y'];
  const mediaById = new Map(project.media.map((m) => [m.id, m]));
  const filters = [`color=c=black:s=${W}x${H}:r=${fps}:d=${num(len)},format=rgba[base0]`];
  let base = 'base0';
  let inputs = 0;
  layers.forEach(({ clip, media }, i) => {
    const next = `base${i + 1}`;
    if (clip.effect) {
      filters.push(...effectFilters(clip, W, H, chunk, base, next, fps));
      base = next;
      return;
    }
    if (clip.text) {
      // text is drawn by libass from an ASS file written next to the render (see electron/ass.js)
      const ass = buildTextAss(clip, W, H, [chunk.start, chunk.end], opts.fontFactors);
      if (ass) {
        const name = `text_${i}_${clip.id.replace(/[^\w-]/g, '')}.ass`;
        if (opts.extraFiles) opts.extraFiles.push({ name, content: ass });
        filters.push(`[${base}]subtitles=filename=${name}:fontsdir=fonts[${next}]`);
        base = next;
      }
      return;
    }
    if (clip.xfade) {
      // both clips on their own black frame, blended by FFmpeg's xfade, then laid on top
      const { type, d } = clip.xfade;
      const sides = [];
      for (const side of ['a', 'b']) {
        const ext = clip.xfade[side];
        const m = mediaById.get(ext.mediaId);
        const label = `x${i}${side}`;
        filters.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${num(d)},format=rgba[${label}c]`);
        if (m && !m.missing && m.hasVideo) {
          const win = clipWindow(ext, { start: clip.start, end: clip.start + d });
          if (m.kind === 'image') args.push('-loop', '1', '-framerate', String(fps), '-t', num(win.read), '-i', m.path);
          else args.push(...(m.alpha ? ['-c:v', 'libvpx-vp9'] : []), '-ss', num(win.seek), '-t', num(win.read), '-i', m.path);
          const { parts, x, y } = layerFilters(ext, m, W, H, `${inputs++}:v`, `${label}l`, win, fps);
          filters.push(...parts);
          filters.push(`[${label}c][${label}l]overlay=x=${x}:y=${y}:eof_action=${side === 'a' ? 'repeat' : 'pass'}:format=auto,format=yuv420p,settb=AVTB[${label}]`);
        } else filters.push(`[${label}c]format=yuv420p,settb=AVTB[${label}]`);
        sides.push(label);
      }
      filters.push(`[${sides[0]}][${sides[1]}]xfade=transition=${type}:duration=${num(Math.max(1 / fps, d - 1 / fps))}:offset=0,format=rgba,setpts=PTS-STARTPTS+${num(clip.start - chunk.start)}/TB[l${i}]`);
      filters.push(`[${base}][l${i}]overlay=x=0:y=0:eof_action=pass:format=auto[${next}]`);
      base = next;
      return;
    }
    const win = clipWindow(clip, chunk);
    if (media.kind === 'image') args.push('-loop', '1', '-framerate', String(fps), '-t', num(win.read), '-i', media.path);
    else args.push(...(media.alpha ? ['-c:v', 'libvpx-vp9'] : []), '-ss', num(win.seek), '-t', num(win.read), '-i', media.path);
    const videoInput = inputs++;
    let maskLabel;
    if (clip._maskFile) {
      args.push('-loop', '1', '-t', num(win.tLen + 1), '-i', clip._maskFile);
      maskLabel = `${inputs++}:v`;
    }
    const { parts, x, y } = layerFilters(clip, media, W, H, `${videoInput}:v`, `l${i}`, win, fps, maskLabel);
    filters.push(...parts);
    if (clip.blend && clip.blend !== 'normal' && BLEND[clip.blend]) {
      // blend: mix the layer with what is below using a blend mode, only where the layer is
      filters.push(`color=c=black@0:s=${W}x${H}:r=${fps}:d=${num(len)},format=rgba[l${i}cv]`);
      filters.push(`[l${i}cv][l${i}]overlay=x=${x}:y=${y}:eof_action=pass:format=auto,split=2[l${i}f1][l${i}f2]`);
      filters.push(`[${base}]split=2[b${i}a][b${i}b]`);
      filters.push(`[b${i}a]format=gbrap[b${i}g]`, `[l${i}f1]format=gbrap[l${i}g]`);
      filters.push(`[b${i}g][l${i}g]blend=all_mode=${BLEND[clip.blend]},format=rgba[l${i}bl]`);
      filters.push(`[l${i}f2]alphaextract[l${i}al]`, `[l${i}bl][l${i}al]alphamerge[l${i}bm]`);
      filters.push(`[b${i}b][l${i}bm]overlay=x=0:y=0:format=auto[${next}]`);
    } else filters.push(`[${base}][l${i}]overlay=x=${x}:y=${y}:eof_action=pass:format=auto[${next}]`);
    base = next;
  });
  // Burned in captions: a relative file name (FFmpeg runs inside the export's temp folder),
  // which avoids the escaping trouble of Windows paths inside a filter graph.
  const subs = opts.subtitles ? `subtitles=filename=${opts.subtitles}:fontsdir=fonts,` : '';
  // optional final sharpening for soft footage
  const sharpen = { light: 'unsharp=5:5:0.5:5:5:0,', strong: 'unsharp=5:5:1.0:5:5:0,' }[opts.sharpen] || '';
  filters.push(`[${base}]${subs}${sharpen}format=yuv420p[vout]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[vout]', '-t', num(len), '-r', String(fps), ...encoderArgs(opts, fps), '-an', outFile);
  return args;
}

/** Arguments for mixing the audio of one chunk into a WAV file. */
function audioChunkArgs(project, chunk, outFile) {
  const len = chunk.end - chunk.start;
  const { audio } = exportClips(project);
  const clips = audio.filter(({ clip }) => clip.start < chunk.end - EPS && clipEnd(clip) > chunk.start + EPS);
  const args = ['-y'];
  const filters = [];
  clips.forEach(({ clip, media }, i) => {
    const win = clipWindow(clip, chunk);
    args.push('-ss', num(win.seek), '-t', num(win.read), '-i', media.path);
    const vol = kfs(clip, 'volume') ? `volume=volume='${kfExpr(clip, 'volume', srcExpr(clip, win, 't'))}':eval=frame` : `volume=${num(clip.volume)}`;
    const chain = ['asetpts=PTS-STARTPTS', 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', ...atempo(clip.speed || 1), vol];
    if (win.fadeIn) chain.push(`afade=t=in:st=${num(win.fadeIn.st)}:d=${num(win.fadeIn.d)}`);
    if (win.fadeOut) chain.push(`afade=t=out:st=${num(win.fadeOut.st)}:d=${num(win.fadeOut.d)}`);
    if (win.lead > 0) chain.push(`atrim=start=${num(win.lead)}`, 'asetpts=PTS-STARTPTS');
    const ms = Math.round(win.offset * 1000);
    if (ms > 0) chain.push(`adelay=${ms}:all=1`);
    filters.push(`[${i}:a]${chain.join(',')}[a${i}]`);
  });
  if (clips.length) {
    filters.push(`${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:duration=longest,apad,atrim=0:${num(len)}[aout]`);
  } else {
    args.push('-f', 'lavfi', '-t', num(len), '-i', 'anullsrc=r=48000:cl=stereo');
    filters.push(`[0:a]atrim=0:${num(len)}[aout]`);
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[aout]', '-t', num(len), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', outFile);
  return args;
}

module.exports = { expandTransitions, planChunks, videoChunkArgs, audioChunkArgs, encoderArgs, exportClips, clipWindow, kfExpr };
