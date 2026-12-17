// Live video: reads the desktop's H.264 stream and fans it out to viewers.
//
// The desktop sends Annex B H.264 with an access unit delimiter (AUD) before every
// frame and SPS/PPS before every keyframe. We cut the stream into frames at the AUDs
// and keep the current group of pictures (last keyframe + the frames after it), so a
// new viewer gets a picture right away. Viewers decode with WebCodecs.
//
// Binary WebSocket messages: [1 byte kind][payload]
//   kind 1 = H.264 keyframe, 2 = H.264 delta frame (payload: Annex B, no AUD)
//   kind 3 = JPEG frame (fallback for browsers without WebCodecs)
import { config } from './config.ts'
import { sandbox } from './sandbox.ts'

export const KIND_KEY = 1
export const KIND_DELTA = 2
export const KIND_JPEG = 3

export interface VideoSink {
  /** false = the viewer is too far behind; skip until the next keyframe */
  write: (msg: Buffer, key: boolean) => boolean
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Start of the next AUD ("00 00 01 09" or "00 00 00 01 09") whose 0x09 byte is at or after `from`, or -1. */
function findAud(buf: Buffer, from: number): number {
  for (let i = buf.indexOf(0x09, Math.max(3, from)); i !== -1; i = buf.indexOf(0x09, i + 1)) {
    if (buf[i - 1] === 1 && buf[i - 2] === 0 && buf[i - 3] === 0) return buf[i - 4] === 0 ? i - 4 : i - 3
  }
  return -1
}

/** Drops the leading AUD and reports whether the frame holds an IDR slice. */
function frameOf(au: Buffer): { data: Buffer; key: boolean } {
  let start = -1
  let key = false
  for (let i = 0; i + 3 < au.length; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) {
      const type = au[i + 3] & 0x1f
      const at = i > 0 && au[i - 1] === 0 ? i - 1 : i
      if (start === -1 && type !== 9) start = at
      if (type === 5) {
        key = true
        break
      }
      i += 3
    }
  }
  return { data: start === -1 ? au : au.subarray(start), key }
}

export class VideoRelay {
  private sinks = new Set<VideoSink>()
  private gop: Buffer[] = []
  private controller: AbortController | undefined
  private idleTimer: NodeJS.Timeout | undefined
  private running = false
  frames = 0
  /** The desktop cannot stream video (no ffmpeg); viewers get JPEG frames instead. */
  unsupported = false

  add(sink: VideoSink) {
    this.sinks.add(sink)
    clearTimeout(this.idleTimer)
    // Catch the new viewer up from the last keyframe
    for (const msg of this.gop) if (!sink.write(msg, msg[0] === KIND_KEY)) break
    if (!this.running) void this.run()
  }

  remove(sink: VideoSink) {
    this.sinks.delete(sink)
    if (this.sinks.size === 0) {
      // Keep encoding briefly in case they reload, then let the desktop rest
      clearTimeout(this.idleTimer)
      this.idleTimer = setTimeout(() => this.controller?.abort(), 20_000)
    }
  }

  private publish(au: Buffer) {
    const { data, key } = frameOf(au)
    const msg = Buffer.allocUnsafe(data.length + 1)
    msg[0] = key ? KIND_KEY : KIND_DELTA
    data.copy(msg, 1)
    if (key) this.gop = [msg]
    else if (this.gop.length > 0 && this.gop.length < config.fps * 12) this.gop.push(msg)
    this.frames++
    for (const s of this.sinks) s.write(msg, key)
  }

  private async run() {
    this.running = true
    while (this.sinks.size > 0) {
      this.controller = new AbortController()
      try {
        const res = await sandbox.video(this.controller.signal)
        let buf = Buffer.alloc(0)
        for await (const chunk of res) {
          buf = buf.length ? Buffer.concat([buf, chunk as Uint8Array]) : Buffer.from(chunk as Uint8Array)
          // The buffer starts at an AUD; everything up to the next AUD is one frame.
          // Search from byte 5 so the leading AUD itself is skipped.
          let cut = findAud(buf, 5)
          while (cut > 0) {
            this.publish(buf.subarray(0, cut))
            buf = buf.subarray(cut)
            cut = findAud(buf, 5)
          }
          if (buf.length > 8 * 1024 * 1024) buf = Buffer.alloc(0) // never happens with a sane stream
        }
      } catch (err) {
        const msg = (err as Error).message
        if (msg.includes('501')) {
          if (!this.unsupported) console.warn('[video] the desktop has no ffmpeg; sending JPEG frames instead')
          this.unsupported = true
          break
        }
        if (!this.controller.signal.aborted) console.error('[video]', msg)
      }
      this.gop = []
      if (this.sinks.size > 0) await sleep(1000)
    }
    this.running = false
  }
}
