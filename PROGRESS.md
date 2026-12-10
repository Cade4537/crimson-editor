# Crimson Editor progress

**Overall: 92%** (as of v0.11.0)

Each plan section has a weight for how much work it is. Its share of the total counts toward the percentage by how much of it is done.

| Section | Weight | Done | Notes |
|---|---|---|---|
| Media | 4 | 100% | |
| Timeline and editing | 8 | 100% | |
| Media visualization | 5 | 100% | |
| Dead space removal | 4 | 100% | |
| Horizontal to vertical | 3 | 100% | |
| Subtitles (local AI) | 6 | 90% | Runs on the CPU; GPU speedup and more animation styles still to do |
| Keyframes and speed | 8 | 100% | |
| Transitions | 6 | 85% | Custom shader transitions and audio crossfades still to do |
| Masking and compositing | 5 | 75% | Keyframed masks, picture in picture border and shadow still to do |
| Background removal | 6 | 80% | Edge refine controls and a faster people model still to do |
| Motion tracking | 6 | 80% | Tracking scale and rotation, and planar tracking still to do |
| Stabilization | 3 | 85% | Rolling shutter correction and a live preview of the strength still to do |
| Text, stickers, overlays | 6 | 100% | |
| Enhance (AI upscale) | 3 | 90% | Added at Caden's request. A faster model for 4K sources still to do |
| Effects and filters | 6 | 85% | Lens flare and body outline still to do |
| Audio | 2 | 100% | |
| Preview player | 5 | 85% | Needs the GPU (WebGL) renderer once effects arrive |
| Export | 5 | 100% | |
| Project handling | 3 | 100% | |
| Shortcuts | 2 | 100% | |
| Look and distribution | 3 | 85% | Bundled AI models still to do |

## Release log

### v0.11.0 (92%)
LUTs: the Color panel has a LUT section with 8 built in looks made for Crimson Editor (Teal and Orange, Warm Film, Cool Night, Bleach Bypass, Vintage Fade, Crimson, Mono Contrast, Vibrant), plus Import .cube for any 3D LUT from the internet or a camera maker. A strength slider blends it with the original. The LUT goes on first, so the filter, brightness, contrast and other color settings work on top of it. The preview runs it on the graphics card (with a processor fallback for PCs without WebGL), and preview and export match within a few color levels.

### v0.10.0 (91%)
Stickers: a built in pack of 31 original stickers (arrows, circle and underline highlights, X and check, stars, hearts, fire, crowns, reaction faces, WOW, OMG, LOL, BRUH, NEW, and gaming badges like GG, CLUTCH, ACE and a crosshair). Open the Stickers tab and click one to drop it on top at the playhead. Loop animations: Bounce, Pulse, Heartbeat, Wiggle, Spin and Float with speed and amount sliders, for stickers, text, images and video clips. The preview and the export match (within 2 px in testing).

### v0.9.0 (90%)
Enhance: an AI upscaler (Real-ESRGAN, built into the app, no download) for soft, fuzzy or low resolution clips. Pick a clip and choose Sharpen (cleans up at the same size) or upscale to 720p, 1080p, 1440p or 4K. Natural keeps some of the original texture, Full AI uses only the AI result. It works per clip, shows the time left and can be cancelled, and Off puts the original back. Export now has a Sharpen setting (Off, Light, Strong) for the whole video. The new section counts toward the total, so the percentage stays at 90.

### v0.8.0 (90%)
Motion tracking: select a blur box, text or sticker, park it over something that moves and press Track motion; it follows the target and writes position keyframes you can fix by hand (in testing it stayed within 3 px of a fast moving square for the whole clip). Background removal: Cut out removes the background from any clip with a local AI model (5 MB, downloads once), and Cut out people uses a sharper model for people (168 MB). Runs on this PC, on the graphics card when Windows allows it. Screen key removes a green or blue screen with strength and soft edge sliders and a color picker for odd screens. Both make a transparent copy of the footage, so the preview and export match and Keep puts the original back.

### v0.7.0 (80%)
Fixes: the speech engine is now built for any CPU from roughly the last 10 years (AVX2) instead of the build machine's exact CPU, which could crash subtitles on some PCs in v0.3.0 to v0.5.0. Exported text and captions are measured against the bundled FFmpeg at export time, so they match the preview size on every FFmpeg build, and the bundled fonts carry unique names so FFmpeg can't pick a different font. v0.6.0 was never published because of these test failures; its features ship in this release.

Beat detection: select a music clip and press Detect beats; beats show as ticks on the clip, and clips, cuts and the playhead snap to them (tested at 100, 120 and 140 BPM, and it says so when a track has no clear beat). Stabilize: Light, Medium or Strong on shaky clips (two pass vidstab with a slight auto zoom; Off restores the original); in testing it cut frame to frame shake by 57 percent. Removed tab in the media panel: every piece cut by dead space removal is listed with a thumbnail and can be dragged back onto the timeline or put back at the playhead. Color labels for clips. Exports run in the background: close the Export window and keep editing while a progress chip shows in the title bar.

### v0.6.0 (75%)
Color: 10 one tap filters (Cinematic, Vivid, Warm, Cool, Vintage, Faded, Black & white, Noir, Portrait, Food) with strength, plus brightness, contrast, saturation and temperature. Effects: blur, camera shake, VHS, glitch and vignette. Masks: box, rounded, circle, heart, star, split and filmstrip with soft edge and invert. Blend modes: multiply, screen, overlay, darken, lighten, difference and add. Text: T or the Text menu adds titles, lower thirds, sponsor credits, chapters, end cards and caption boxes in Montserrat, Bebas Neue or Inter, with color, outline, background box, alignment, fade/pop/slide/typewriter in and out, and keyframes; drag text in the preview. Exported text and captions now match the preview size exactly (captions used to export slightly smaller).

### v0.5.0 (63%)
Speed: 0.25x to 4x presets, a free speed slider (1/8x to 8x), and speed ramps (Montage, Hero, Bullet, Flash in, Flash out) with a curve editor; sound keeps its pitch at constant speeds and is muted on ramps. Every cut, trim, ripple and dead space removal stays frame exact on sped up and ramped clips. Reverse (Ctrl+R, again to undo) and freeze frame (Shift+F, holds 2 seconds and pushes the rest). 19 transitions (dissolve, dips, pushes, wipes, soft wipes, circles, clock, zoom, blur, pixelate) with length control and "use on every cut", shown on the timeline; exports through FFmpeg's xfade so they match the preview.

### v0.4.0 (52%)
Keyframes: animate scale, position, rotation, opacity and volume with the ◆ buttons in the clip panel, choose how each keyframe moves to the next (smoothly, steadily or jump), jump between keyframes, and see them as diamonds on timeline clips. Blur boxes for hiding sensitive info: B or the Blur box button adds one at the playhead on a track above everything; choose blur or pixelate, box or oval, strength and size; drag and resize it right in the preview; keyframe its position to follow something moving. Clips can also be dragged and resized in the preview. Exports match the preview, including animated scale and rotation.

### v0.3.0 (45%)
Free local subtitles with whisper.cpp: pick a track, generate, and the words appear as a Subtitles lane on the timeline and in the preview. Speech models download once (142 MB fast or 466 MB accurate, English or any language). Captions are built from each clip's speech, so they stay in sync through trims, cuts and dead space removal. Styles: Bold pop, One word, Crimson and Classic presets, with size, height, words at a time, outline, colors, spoken word highlight, all caps and background box. Click any line to fix a word. Burn subtitles into exports or save an .srt file.

### v0.2.0 (39%)
Ripple trim (on by default, R to toggle, hold Alt to flip for one drag): dragging a clip edge pushes later clips instead of covering them, so dead space can be pulled back without losing the next piece. Fast seek copies: long or heavy videos get a 540p preview copy in the background, so jumping anywhere in a multi hour recording shows the frame in well under a second (tested: about 0.9s average down to under 0.1s). Smoother playback across cuts: upcoming clips are parked on their first frame up to 8 seconds ahead, no extra seek when a clip starts, and the last frame stays on screen instead of flashing black.

### v0.1.0 (37%)
Media import with thumbnails, hover scrubbing, filmstrips and waveforms. Multi track timeline with move, trim, split, razor, ripple delete, close gaps, snapping, markers, track lock, hide, mute and solo, and linked audio. Dead space removal that never deletes footage. One click vertical (full or blur fill). Clip frame, scale, position, rotation, mirror, opacity, volume and fades. Live preview with J/K/L and safe area guides. Export presets with GPU encoding. Save, open, autosave, crash recovery, undo and redo. Rebindable shortcuts. Auto updating installer and portable exe.
