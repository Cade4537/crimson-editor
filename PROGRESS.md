# Crimson Editor progress

**Overall: 52%** (as of v0.4.0)

Each plan section has a weight for how much work it is. Its share of the total counts toward the percentage by how much of it is done.

| Section | Weight | Done | Notes |
|---|---|---|---|
| Media | 4 | 100% | |
| Timeline and editing | 8 | 88% | Reverse and freeze frame still to do |
| Media visualization | 5 | 70% | Beat detection, beat snapping, speed curve markers, color labels still to do |
| Dead space removal | 4 | 92% | Removed sections panel still to do |
| Horizontal to vertical | 3 | 80% | Keyframed crop position still to do |
| Subtitles (local AI) | 6 | 90% | Runs on the CPU; GPU speedup and more animation styles still to do |
| Keyframes and speed | 8 | 55% | Keyframes done; speed changes and speed ramps still to do |
| Transitions | 6 | 0% | Fades only so far |
| Masking and compositing | 5 | 15% | Box and oval blur areas; shape masks on clips, blend modes, picture in picture styling still to do |
| Background removal | 6 | 0% | |
| Motion tracking | 6 | 0% | |
| Stabilization | 3 | 0% | |
| Text, stickers, overlays | 6 | 5% | Images can be layered as overlays |
| Effects and filters | 6 | 10% | Blur and pixelate boxes |
| Audio | 2 | 100% | |
| Preview player | 5 | 85% | Needs the GPU (WebGL) renderer once effects arrive |
| Export | 5 | 85% | Background export queue still to do |
| Project handling | 3 | 100% | |
| Shortcuts | 2 | 100% | |
| Look and distribution | 3 | 85% | Bundled AI models still to do |

## Release log

### v0.4.0 (52%)
Keyframes: animate scale, position, rotation, opacity and volume with the ◆ buttons in the clip panel, choose how each keyframe moves to the next (smoothly, steadily or jump), jump between keyframes, and see them as diamonds on timeline clips. Blur boxes for hiding sensitive info: B or the Blur box button adds one at the playhead on a track above everything; choose blur or pixelate, box or oval, strength and size; drag and resize it right in the preview; keyframe its position to follow something moving. Clips can also be dragged and resized in the preview. Exports match the preview, including animated scale and rotation.

### v0.3.0 (45%)
Free local subtitles with whisper.cpp: pick a track, generate, and the words appear as a Subtitles lane on the timeline and in the preview. Speech models download once (142 MB fast or 466 MB accurate, English or any language). Captions are built from each clip's speech, so they stay in sync through trims, cuts and dead space removal. Styles: Bold pop, One word, Crimson and Classic presets, with size, height, words at a time, outline, colors, spoken word highlight, all caps and background box. Click any line to fix a word. Burn subtitles into exports or save an .srt file.

### v0.2.0 (39%)
Ripple trim (on by default, R to toggle, hold Alt to flip for one drag): dragging a clip edge pushes later clips instead of covering them, so dead space can be pulled back without losing the next piece. Fast seek copies: long or heavy videos get a 540p preview copy in the background, so jumping anywhere in a multi hour recording shows the frame in well under a second (tested: about 0.9s average down to under 0.1s). Smoother playback across cuts: upcoming clips are parked on their first frame up to 8 seconds ahead, no extra seek when a clip starts, and the last frame stays on screen instead of flashing black.

### v0.1.0 (37%)
Media import with thumbnails, hover scrubbing, filmstrips and waveforms. Multi track timeline with move, trim, split, razor, ripple delete, close gaps, snapping, markers, track lock, hide, mute and solo, and linked audio. Dead space removal that never deletes footage. One click vertical (full or blur fill). Clip frame, scale, position, rotation, mirror, opacity, volume and fades. Live preview with J/K/L and safe area guides. Export presets with GPU encoding. Save, open, autosave, crash recovery, undo and redo. Rebindable shortcuts. Auto updating installer and portable exe.
