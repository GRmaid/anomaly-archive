import fs from 'node:fs'
import path from 'node:path'

/**
 * A small JSON file with debounced, atomic writes.
 * Writes go to `<file>.tmp` and are renamed into place, so a crash mid-write
 * never leaves a truncated file behind.
 */
export class JsonFile<T> {
  readonly file: string
  private readonly makeDefault: () => T
  private timer: NodeJS.Timeout | null = null
  private pending: T | null = null

  constructor(file: string, makeDefault: () => T) {
    this.file = file
    this.makeDefault = makeDefault
  }

  load(): T {
    try {
      const raw = fs.readFileSync(this.file, 'utf8')
      return JSON.parse(raw) as T
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        // Keep the unreadable file next to the fresh one so nothing is lost silently.
        try {
          fs.copyFileSync(this.file, `${this.file}.corrupt-${Date.now()}`)
        } catch {
          /* best effort */
        }
      }
      return this.makeDefault()
    }
  }

  /** Schedule a write; repeated calls within `delayMs` collapse into one. */
  save(data: T, delayMs = 0): void {
    this.pending = data
    if (this.timer) clearTimeout(this.timer)
    if (delayMs > 0) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.flush()
      }, delayMs)
      // Do not keep the process alive just to flush.
      this.timer.unref?.()
    } else {
      this.flush()
    }
  }

  /** Write pending data immediately. */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pending === null) return
    this.writeSync(this.pending)
    this.pending = null
  }

  private writeSync(data: T): void {
    const tmp = `${this.file}.tmp`
    let text: string
    try {
      text = JSON.stringify(data)
    } catch (err) {
      // Non-serialisable data must not destroy the previously saved state.
      console.error('[store] cannot serialise', this.file, err)
      return
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true })
        fs.writeFileSync(tmp, text, 'utf8')
        fs.renameSync(tmp, this.file)
        return
      } catch (err) {
        // Windows can briefly lock the target (indexer, antivirus); retry shortly.
        const code = (err as NodeJS.ErrnoException).code
        if (attempt === 2 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
          console.error('[store] write failed', this.file, err)
          return
        }
        const until = Date.now() + 40
        while (Date.now() < until) {
          /* spin briefly */
        }
      }
    }
  }
}
