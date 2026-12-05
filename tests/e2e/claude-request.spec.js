import { test, expect } from '@playwright/test'

const callClaude = async (page, model, reasoningEffort = 'high') => {
  let body, headers
  await page.route('https://api.anthropic.com/**', async route => {
    body = route.request().postDataJSON()
    headers = route.request().headers()
    await route.fulfill({ json: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Marked.' }], stop_reason: 'end_turn' } })
  })
  await page.goto('/')
  const text = await page.evaluate(async ({ model, reasoningEffort }) => {
    const { setStoredApiKey, callChatCompletion } = await import('/src/services/llmProviders.js')
    setStoredApiKey('anthropic', 'synthetic-key')
    const result = await callChatCompletion({ providerId: 'anthropic', model, temperature: 0.2, maxTokens: 2200, reasoningEffort, messages: [{ role: 'system', content: 'Mark it.' }, { role: 'user', content: 'Submission' }] })
    return result.text
  }, { model, reasoningEffort })
  return { body, headers, text }
}

test('Claude Opus 5.5 request has no temperature, room for thinking, effort and refusal fallback', async ({ page }) => {
  const { body, headers, text } = await callClaude(page, 'claude-opus-5-5')
  expect(text).toBe('Marked.')
  expect(body).not.toHaveProperty('temperature')
  expect(body.max_tokens).toBe(16000)
  expect(body.output_config).toEqual({ effort: 'high' })
  expect(body.fallbacks).toBe('default')
  expect(headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01')
  expect(body.system).toBe('Mark it.')
})

test('Claude Haiku 4.5 gets no effort or fallback', async ({ page }) => {
  const { body, headers } = await callClaude(page, 'claude-haiku-4-5-20251001')
  expect(body).not.toHaveProperty('temperature')
  expect(body).not.toHaveProperty('output_config')
  expect(body).not.toHaveProperty('fallbacks')
  expect(headers['anthropic-beta']).toBeUndefined()
})

test('a Claude refusal becomes a clear error', async ({ page }) => {
  await page.route('https://api.anthropic.com/**', route => route.fulfill({ json: { content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null, explanation: 'Synthetic decline.' } } }))
  await page.goto('/')
  const error = await page.evaluate(async () => {
    const { setStoredApiKey, callChatCompletion } = await import('/src/services/llmProviders.js')
    setStoredApiKey('anthropic', 'synthetic-key')
    try { await callChatCompletion({ providerId: 'anthropic', model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'x' }] }); return '' } catch (error) { return error.message }
  })
  expect(error).toBe('Claude declined this request: Synthetic decline.')
})

test('reasoning effort choices are offered for current Claude models', async ({ page }) => {
  await page.goto('/')
  const efforts = await page.evaluate(async () => {
    const { getSupportedReasoningEfforts } = await import('/src/services/aiModelService.js')
    return { opus: getSupportedReasoningEfforts('claude-opus-5-5'), haiku4: getSupportedReasoningEfforts('claude-haiku-4-5-20251001') }
  })
  expect(efforts.opus).toEqual(['low', 'medium', 'high', 'xhigh'])
  expect(efforts.haiku4).toEqual(['medium'])
})
