import fs from 'node:fs'
import path from 'node:path'

let logFile: string | null = null
const MAX_BYTES = 2 * 1024 * 1024

/** Point the logger at `<dir>/logs/main.log`. Safe to call more than once. */
export function initLog(dir: string): void {
  try {
    const logs = path.join(dir, 'logs')
    fs.mkdirSync(logs, { recursive: true })
    logFile = path.join(logs, 'main.log')
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_BYTES) {
      fs.renameSync(logFile, `${logFile}.1`)
    }
  } catch {
    logFile = null
  }
}

function stamp(): string {
  return new Date().toISOString().replace('T', ' ').replace('Z', '')
}

function write(level: string, args: unknown[]): void {
  const line = args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ''}`
      if (typeof a === 'object' && a !== null) {
        try {
          return JSON.stringify(a)
        } catch {
          return String(a)
        }
      }
      return String(a)
    })
    .join(' ')
  const out = `[${stamp()}] [${level}] ${line}`
  // eslint-disable-next-line no-console
  console[level === 'ERROR' ? 'error' : level === 'WARN' ? 'warn' : 'log'](out)
  if (!logFile) return
  try {
    fs.appendFileSync(logFile, `${out}\n`)
  } catch {
    /* logging must never take the app down */
  }
}

export const log = {
  info: (...args: unknown[]): void => write('INFO', args),
  warn: (...args: unknown[]): void => write('WARN', args),
  error: (...args: unknown[]): void => write('ERROR', args),
  debug: (...args: unknown[]): void => {
    if (process.env.AANET_DEBUG) write('DEBUG', args)
  }
}

export function logPath(): string | null {
  return logFile
}
