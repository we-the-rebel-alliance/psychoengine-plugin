# Preview and authoring jobs

Use a fresh request key for each new observation. Identical retries can return the original evidence and timings. Run preview work in a session with read and execute grants, plus stage and commit for edits. The preview host needs Unix, Node, Playwright, Chromium with WebGPU and the built player. Read operations change no state; captures, renders, exports and film previews ask for confirmation under `ask-changes`, follow your OpenCode rules under `all`, and are denied under `read-only`. Set the `projectRoot` option to confine project paths, and keep output paths inside the project. Not for Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku.

## Capture

In a Psychoscript program, start with `const {scene,render}=studio()`. The initial revision is `ctx.revision`. Use `scene.snapshot()` for the current revision ID, `await scene.update(ops)` to commit and `await scene.undo()` to invert the last update. An explicit undo argument identifies the edit to revert. Earlier commits survive a later script error.

```js
const {scene, render} = studio()
const bow = {eye:[12,1.98,11], target:[5,1.4,0], fov:38}
const shot = await render.capture({camera:bow,tick:160,warmup:16})
const sheet = await render.capture({
    views:["camera","$game",bow,{eye:[0,24,18],target:[0,0,0]}],
    tick:160, resolution:[640,360]
})
const clip = await render.capture({
    camera:bow, tick:80, duration:2, fps:24, audio:true, format:"mp4"
})
await render.close()
return {image:shot.image.id, sheet:sheet.image.id, video:clip.videoPath, audio:clip.audioPath}
```

A camera ID uses its authored transform. `$game` uses the gameplay camera. Omit `camera` to use gameplay with an opening camera fallback. Use an inline lens for a temporary view with `fov` in degrees. Name additional cameras by creating entities with a `Camera` component. Captures start at the opening state or use a supplied recording. Ticks are absolute at 60 Hz. Clips sample the nearest tick for each frame. Verify the digest and tick before comparing.

The first capture checks build inputs and seals a build when needed. Later calls reuse a private session renderer. Compatible script and environment edits reload in place. Other changes can replace the page. Check `warm`, `loaded`, `reloaded`, `build` and `elapsedMs`. The worker expires after three idle minutes. `render.close` releases it early. For cross-level playback use `view.diagnose`.

Resolution defaults to 1280 by 720 per view, with a minimum of 64 by 64 and a maximum of 3840 by 2160. Warmup defaults to 16 draws at the same tick and accepts 0 to 96. Choose 1 to 8 still views up to 16 million combined pixels, or one camera with up to 600 frames or a duration in seconds up to 60 s at 1 to 60 fps and 300 million total pixels. Clips encode to verified VP9 WebM by default or H.264 MP4 with even width and height using AVFoundation on macOS or FFmpeg elsewhere. Set `audio: true` on any clip to synthesise the deterministic 48 kHz stereo simulation mix, mux it into the video and retain the standalone WAV in `audioPath`. Set optional `pass` on any still or clip to inspect lighting or G-buffer data in motion. Each artifact is capped at 64 MiB. Use `film.render` or `film.direct` for larger deliveries.

Use `await render.compare(before,after)` for equal-size images. A fail verdict reports visible differences, which may be intended. Check `conditionsMatch`, `mismatches` and `difference.changed`. CLI preview paths point to project-local evidence. MCP includes up to four recent JPEG thumbnails plus `resource_link` references for video and audio. Use `artifact.read` for original bytes. Through MCP call `psychoengine_render_capture`, `psychoengine_script_run` or `psychoengine_call` for the same operations.

## Budget and recovery

| Operation | Default steps, heap MiB, timeout ms | Maximum |
| --- | --- | --- |
| `script.run` | 10,000,000, 64, 190,000 | 20,000,000, 128, 190,000 |
| `script.submit` | 100,000,000, 128, 600,000 | 500,000,000, 512, 1,800,000 |

Use `maxSteps`, `heapMiB` and `timeoutMs`. Script execution uses thread CPU time. The host also checks elapsed time before each call. An in-flight host call has its own deadline. Keep source within 128 KiB, each call under 1 MiB, total host results within 8 MiB and at most 128 calls. Inspect usage and subtract `hostLines` from error line numbers. Gameplay limits are independent.

Submit long scripts with `script.submit`, then poll the job with the `psychoengine_job_status` tool after loading the `job` domain or by passing operation `"job.status"` to `psychoengine_call`, and wait with `psychoengine_job_wait` or operation `"job.wait"`. Use `await checkpoint(25,{next:4})` in submitted scripts and store a small JSON cursor within 64 KiB. Poll `progress.checkpoint`, then read `result.result` and `result.previews` on success. Repeat `psychoengine_job_wait` if the job is still running. Cancel with `psychoengine_job_cancel` or operation `"job.cancel"` and release its lease. Resume from `progress.checkpoint` or `error.lastProgress.checkpoint` by passing the cursor as input to a new submission and reading `ctx.input`. Verify committed edits before resuming.

## Inspect a synchronised frame

Use `passes` for diagnostic capture. Without that option the regular preview, sheet and clip workflow is unchanged. Run this as a `psychoengine_script_run` body in a session with read and execute access. See [diagnostics](diagnostics.md) for channel names and measurements.
