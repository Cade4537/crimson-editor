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

const clipEnd = (c) => c.start + (c.out - c.in);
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
      const m = media.get(c.mediaId);
      if (c.trackId === t.id && m && m.hasVideo && !m.missing) video.push({ clip: c, media: m, layer });
    }
  });
  for (const t of project.tracks.filter((t) => t.kind === 'audio')) {
    if (!audible.has(t.id)) continue;
    for (const c of project.clips) {
      const m = media.get(c.mediaId);
      if (c.trackId === t.id && m && m.hasAudio && !m.missing && c.volume > 0) audio.push({ clip: c, media: m });
    }
  }
  return { video, audio };
}

/** Split [start, end) into chunks on frame boundaries, each touching only a limited number of clips. */
function planChunks(project, start, end, maxInputs = MAX_INPUTS_PER_CHUNK) {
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
  const points = [...cuts].sort((a, b) => a - b);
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
    while (ch.end - s > MAX_CHUNK_SECONDS + EPS) {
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
  const dur = c.out - c.in;
  const skip = Math.max(0, chunk.start - c.start);
  const len = Math.min(clipEnd(c), chunk.end) - Math.max(c.start, chunk.start);
  let lead = 0;
  if (c.fadeIn > 0 && skip > 0 && skip < c.fadeIn) lead = skip;
  if (c.fadeOut > 0 && skip > dur - c.fadeOut) lead = Math.max(lead, Math.min(skip, skip - (dur - c.fadeOut)));
  const fadeInSt = skip < c.fadeIn ? lead - skip : null; // 0 when used
  const fadeOutSt = c.fadeOut > 0 ? dur - c.fadeOut - skip + lead : null;
  return {
    seek: c.in + skip - lead,
    read: len + lead,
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

/** FFmpeg filters that place one video clip in the frame (mirrors src/lib/compose.ts). */
function layerFilters(c, m, W, H, inLabel, outLabel, win, fps) {
  const parts = [];
  const pre = [`setpts=PTS-STARTPTS`, `fps=${fps}`];
  if (c.mirror) pre.push('hflip');
  const s = c.scale || 1;
  const fit = `scale=w=${even(W * s)}:h=${even(H * s)}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  const fill = `scale=w=${even(W * s)}:h=${even(H * s)}:force_original_aspect_ratio=increase:force_divisible_by=2`;
  const X = num((c.x || 0) * W);
  const Y = num((c.y || 0) * H);
  const post = [];
  if (c.rotation) {
    const a = `${num(c.rotation)}*PI/180`;
    post.push('format=rgba', `rotate=${a}:ow=rotw(${a}):oh=roth(${a}):c=none`);
  }
  post.push('format=rgba');
  if (c.opacity != null && c.opacity < 1) post.push(`colorchannelmixer=aa=${num(Math.max(0, c.opacity))}`);
  if (win.fadeIn) post.push(`fade=t=in:st=${num(win.fadeIn.st)}:d=${num(win.fadeIn.d)}:alpha=1`);
  if (win.fadeOut) post.push(`fade=t=out:st=${num(win.fadeOut.st)}:d=${num(win.fadeOut.d)}:alpha=1`);
  if (win.lead > 0) post.push(`trim=start=${num(win.lead)}`, 'setpts=PTS-STARTPTS');
  post.push(`setpts=PTS+${num(win.offset)}/TB`);

  if (c.frame === 'blur' && m.width && m.height) {
    const sigma = num(Math.max(1, (c.blurAmount || 30) * (H / 1080)));
    const fg = `${inLabel}_fg`;
    const bg = `${inLabel}_bg`;
    parts.push(`[${inLabel}]${pre.join(',')},split=2[${fg}0][${bg}0]`);
    parts.push(`[${bg}0]scale=w=${even(W)}:h=${even(H)}:force_original_aspect_ratio=increase,crop=${even(W)}:${even(H)},gblur=sigma=${sigma},setsar=1[${bg}]`);
    parts.push(`[${fg}0]${fit},setsar=1[${fg}]`);
    parts.push(`[${bg}][${fg}]overlay=x=(W-w)/2+${X}:y=(H-h)/2+${Y},${post.join(',')}[${outLabel}]`);
    return { parts, x: '0', y: '0' };
  }
  parts.push(`[${inLabel}]${pre.join(',')},${c.frame === 'fill' ? fill : fit},setsar=1,${post.join(',')}[${outLabel}]`);
  return { parts, x: `(W-w)/2+${X}`, y: `(H-h)/2+${Y}` };
}

/** Arguments for rendering the video of one chunk (no audio). */
function videoChunkArgs(project, chunk, outFile, opts) {
  const W = even(project.width);
  const H = even(project.height);
  const fps = project.fps;
  const len = chunk.end - chunk.start;
  const { video } = exportClips(project);
  const layers = video
    .filter(({ clip }) => clip.start < chunk.end - EPS && clipEnd(clip) > chunk.start + EPS)
    .sort((a, b) => a.layer - b.layer);
  const args = ['-y'];
  const filters = [`color=c=black:s=${W}x${H}:r=${fps}:d=${num(len)},format=rgba[base0]`];
  let base = 'base0';
  layers.forEach(({ clip, media }, i) => {
    const win = clipWindow(clip, chunk);
    if (media.kind === 'image') args.push('-loop', '1', '-framerate', String(fps), '-t', num(win.read), '-i', media.path);
    else args.push('-ss', num(win.seek), '-t', num(win.read), '-i', media.path);
    const { parts, x, y } = layerFilters(clip, media, W, H, `${i}:v`, `l${i}`, win, fps);
    filters.push(...parts);
    const next = `base${i + 1}`;
    filters.push(`[${base}][l${i}]overlay=x=${x}:y=${y}:eof_action=pass:format=auto[${next}]`);
    base = next;
  });
  // Burned in captions: a relative file name (FFmpeg runs inside the export's temp folder),
  // which avoids the escaping trouble of Windows paths inside a filter graph.
  const subs = opts.subtitles ? `subtitles=filename=${opts.subtitles}:fontsdir=fonts,` : '';
  filters.push(`[${base}]${subs}format=yuv420p[vout]`);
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
    const chain = ['asetpts=PTS-STARTPTS', 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', `volume=${num(clip.volume)}`];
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

module.exports = { planChunks, videoChunkArgs, audioChunkArgs, encoderArgs, exportClips, clipWindow };
