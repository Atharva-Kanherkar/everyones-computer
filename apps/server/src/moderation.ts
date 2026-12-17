// Checks every suggestion before anyone else can see it.
import { config } from './config.ts'
import { openai } from './openai.ts'

export type Verdict = { ok: true; text: string } | { ok: false; reason: string }

// Cheap local pass before the model call
const LOCAL_BLOCK: Array<[RegExp, string]> = [
  [/\b(credit ?card|cvv|bank account|wire transfer)\b/i, 'no real money stuff'],
  [/\b(dox|doxx|home address of|swat(ting)?)\b/i, 'no targeting real people'],
  [/\b(ddos|botnet|ransomware|keylogger)\b/i, 'no attacking other people or systems'],
]

export async function moderate(raw: string, signal?: AbortSignal): Promise<Verdict> {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text.length < 3) return { ok: false, reason: 'too short' }
  if (text.length > config.maxSuggestionLength) {
    return { ok: false, reason: `max ${config.maxSuggestionLength} characters` }
  }
  for (const [re, reason] of LOCAL_BLOCK) if (re.test(text)) return { ok: false, reason }

  if (config.moderation === 'off' || config.agentMode === 'mock') return { ok: true, text }

  try {
    const res = await openai().moderations.create({ model: config.openai.moderationModel, input: text }, { signal })
    const r = res.results[0]
    if (!r) return { ok: false, reason: 'could not verify this idea' }
    if (r.flagged) {
      const cats = Object.entries(r.categories ?? {})
        .filter(([, v]) => v)
        .map(([k]) => k.split('/')[0])
      return { ok: false, reason: `flagged: ${[...new Set(cats)].join(', ') || 'unsafe'}` }
    }
    return { ok: true, text }
  } catch (err) {
    // Fail closed: if we cannot check it, nobody sees it
    console.error('[moderation] check failed:', (err as Error).message)
    return { ok: false, reason: 'could not check this right now, try again' }
  }
}
