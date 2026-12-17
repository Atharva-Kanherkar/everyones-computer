import OpenAI from 'openai'
import { config } from './config.ts'

let client: OpenAI | undefined

export function openai(): OpenAI {
  if (!client) {
    if (!config.openai.apiKey) throw new Error('OPENAI_API_KEY is not set')
    client = new OpenAI({
      apiKey: config.openai.apiKey,
      baseURL: config.openai.baseURL,
      defaultHeaders: config.openai.headers,
      timeout: 90_000,
      maxRetries: 2,
    })
  }
  return client
}
