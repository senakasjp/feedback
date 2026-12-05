import JSZip from 'jszip'
import { test, expect } from '@playwright/test'

async function openMarking(page, awardedMark, delayed = false, fixed = false, judgement = 'Evidence assessed against the rubric.') {
  let release
  let sent
  const requests = []
  const requestReceived = new Promise(resolve => { sent = resolve })
  const responseGate = new Promise(resolve => { release = resolve })
  await page.route('https://api.openai.com/**', async route => {
    const body = route.request().postDataJSON()
    requests.push(body)
    const userPrompt = body.messages.filter(message => message.role === 'user').at(-1).content
    const criteria = JSON.parse(userPrompt.split('Criteria:\n')[1].split('Student submission or answer:')[0].trim())
    const categoryName = criteria[0].criterion_name
    const mark = typeof awardedMark === 'object' ? awardedMark[categoryName] : awardedMark
    if (typeof delayed !== 'string' || delayed === categoryName) sent(body)
    if (delayed === true || delayed === categoryName) await responseGate
    await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      criteria: [{ criterion_name: categoryName, awarded_mark: mark, judgement, evidence: ['Measured response time: 2 ms'], improvement_advice: 'Document measurement limits.', suggested_feedback: 'Measured response time is supported.' }],
      overall_feedback: 'Category assessed.'
    }) } }] } })
  })
  await page.addInitScript(fixed => {
    localStorage.clear()
    localStorage.setItem('feedback-ai-apikey-openai', 'synthetic-test-key')
    localStorage.setItem('feedback-subjects', JSON.stringify({ subjects: [{ id: 's', name: 'Mark QA', assessments: [{
      id: 'a', name: 'Rubric assessment', totalMarks: 20, topics: [], knowledgeAreas: [], markingMode: 'percentage',
      categories: [{ id: 'safety', name: 'Safety', allocatedMarks: 10, description: 'Measure response time and discuss limits', markingMode: fixed ? 'fixed' : 'percentage', colorMarks: { red: 0, green: 8 } }, { id: 'other', name: 'Other', allocatedMarks: 10, markingMode: 'percentage' }],
      rubricHtml: '<table><tr><td>Safety: require measurements and discuss limitations</td></tr></table>',
      percentageRanges: [{ color: 'red', lowerPercentage: 0, upperPercentage: 80 }, { color: 'green', lowerPercentage: 80, upperPercentage: 100 }]
    }] }], students: [{ id: 'student', name: 'Synthetic Student', displayName: 'Synthetic Student' }], percentageRanges: [] }))
    localStorage.setItem('feedback-assessment-s-a', JSON.stringify({ paragraphs: [
      { id: 'red', text: 'Safety: Limited evidence.', color: 'red', _source: 'assignment', ...(fixed ? { markInfo: { type: 'fixed', numericValue: 8, color: 'red' } } : {}) },
      { id: 'green', text: 'Safety: Strong measured evidence.', color: 'green', _source: 'assignment' },
      { id: 'other', text: 'Other: Independent feedback.', color: 'green', _source: 'assignment' },
      { id: 'other-red', text: 'Other: Missing supporting evidence.', color: 'red', _source: 'assignment' }
    ], selectedParagraphs: [], categoryMarks: {} }))
    localStorage.setItem('feedback-navigation-state-v1', JSON.stringify({ view: 'subjects' }))
  }, fixed)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open subject Mark QA', exact: true }).click()
  await page.getByRole('button', { name: /Open Feedback/ }).click()
  await expect(page.getByRole('button', { name: 'Assign marks for Safety', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Student:', exact: true }).click()
  await page.getByRole('button', { name: /Synthetic Student/ }).click()
  await page.getByRole('textbox', { name: 'Student Submission or Evidence Notes Input' }).fill('Measured response time: 2 ms\n' + 'Complete submission evidence. '.repeat(1500) + '\nEND OF FULL SUBMISSION')
  return { release, requestReceived, requests }
}

const paragraphCheckbox = (page, text) => page.locator('.paragraph-item').filter({ hasText: text }).getByRole('checkbox')

for (const mark of [8, 0]) {
  test(`assigns ${mark} using the rubric and selects the configured colour band`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const { requestReceived } = await openMarking(page, mark)
    await paragraphCheckbox(page, 'Independent feedback.').check()
    await page.getByRole('spinbutton', { name: 'Marks for Other', exact: true }).fill('9')
    await paragraphCheckbox(page, mark === 8 ? 'Limited evidence.' : 'Strong measured evidence.').check()
    await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
    const request = await requestReceived
    const prompt = JSON.stringify(request.messages)
    expect(prompt).toContain('MANDATORY MARK RATIONALE')
    expect(prompt).toContain('END OF FULL SUBMISSION')
    expect(prompt).toContain('require measurements and discuss limitations')
    await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue(String(mark))
    await expect(paragraphCheckbox(page, mark === 8 ? 'Strong measured evidence.' : 'Limited evidence.')).toBeChecked()
    await expect(paragraphCheckbox(page, mark === 8 ? 'Limited evidence.' : 'Strong measured evidence.')).not.toBeChecked()
    await expect(paragraphCheckbox(page, 'Independent feedback.')).toBeChecked()
    await expect(page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })).toHaveValue('9')
    await expect(page.getByRole('region', { name: 'Mark rationale for Safety', exact: true })).toHaveCount(0)
    await expect(page.locator('.modal.show')).toHaveCount(0)
    await page.getByRole('button', { name: 'Why this mark?', exact: true }).click()
    await expect(page.locator('.modal.show')).toContainText('Measured response time: 2 ms')
    await page.locator('.modal.show').screenshot({ path: `/tmp/rationale-dialog-${mark}.png` })
    await page.locator('.modal.show .btn-close').click()
    await page.screenshot({ path: `/tmp/feedback-assigned-${mark}.png`, fullPage: true })
    const notificationClose = page.getByRole('button', { name: 'Close notification', exact: true })
    if (await notificationClose.isVisible()) await notificationClose.click()
    if (mark === 8) {
      const card = page.locator('.card.border-start').filter({ has: page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true }) })
      for (const theme of ['light', 'dark']) {
        if (theme === 'dark') await page.getByRole('button', { name: 'Switch to Dark Mode', exact: true }).click()
        for (const width of [375, 768, 1280]) {
          await page.setViewportSize({ width, height: 900 })
          await card.locator('.card-header').evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
          const bounds = await card.locator('.card-header').evaluate(element => {
            const header = element.getBoundingClientRect()
            return [...element.querySelectorAll('input, button')].every(control => {
              const r = control.getBoundingClientRect()
              return r.left >= header.left && r.right <= header.right
            })
          })
          expect(bounds).toBe(true)
          await card.locator('.card-header').screenshot({ animations: 'disabled', path: '/tmp/assign-mark-' + theme + '-' + width + '.png' })
        }
      }
    }
    await page.getByRole('button', { name: /Save Student Data/ }).click()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('student-evaluation-student-a') || '{}').categoryMarks?.Safety)).toBe(mark)
    await page.getByRole('button', { name: 'Student:', exact: true }).click()
    await page.getByRole('button', { name: /Synthetic Student/ }).click()
    await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue(String(mark))
    await expect(paragraphCheckbox(page, mark === 8 ? 'Strong measured evidence.' : 'Limited evidence.')).toBeChecked()
    expect(errors).toEqual([])
  })
}

test('rejects out-of-range AI marks without changing existing marks', async ({ page }) => {
  await openMarking(page, 11)
  const mark = page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })
  await mark.fill('3')
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  await expect(page.getByText(/Could not assign marks:/)).toBeVisible()
  await expect(mark).toHaveValue('3')
})

test('does not overwrite manual edits made while an AI mark is pending', async ({ page }) => {
  const { release, requestReceived } = await openMarking(page, 8, true)
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  await requestReceived
  const mark = page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })
  await mark.fill('4')
  release()
  await expect(page.getByText(/changed during marking/)).toBeVisible()
  await expect(mark).toHaveValue('4')
})

test('does not apply an old response after leaving the student', async ({ page }) => {
  const { release, requestReceived } = await openMarking(page, 8, true)
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  await requestReceived
  await page.locator('.app-sidebar-column').getByRole('button', { name: /Back to Assessments/ }).click()
  release()
  await page.getByRole('button', { name: /Open Feedback/ }).click()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('')
})

test('fixed mode selects the configured colour instead of stale paragraph metadata', async ({ page }) => {
  await openMarking(page, 8, false, true)
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('8')
  await expect(paragraphCheckbox(page, 'Strong measured evidence.')).toBeChecked()
  await expect(paragraphCheckbox(page, 'Limited evidence.')).not.toBeChecked()
})

test('assigns all heading marks and colour bands together and replaces existing marks on request', async ({ page }) => {
  const { requests } = await openMarking(page, { Safety: 8, Other: 9 })
  await paragraphCheckbox(page, 'Limited evidence.').check()
  await paragraphCheckbox(page, 'Missing supporting evidence.').check()
  await page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true }).fill('2')
  await page.getByRole('spinbutton', { name: 'Marks for Other', exact: true }).fill('3')
  await page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('8')
  await expect(page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })).toHaveValue('9')
  await expect(paragraphCheckbox(page, 'Strong measured evidence.')).toBeChecked()
  await expect(paragraphCheckbox(page, 'Independent feedback.')).toBeChecked()
  await expect(paragraphCheckbox(page, 'Limited evidence.')).not.toBeChecked()
  await expect(paragraphCheckbox(page, 'Missing supporting evidence.')).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Why this mark?', exact: true })).toHaveCount(2)
  expect(requests).toHaveLength(2)
  for (const request of requests) {
    expect(JSON.stringify(request.messages)).toContain('END OF FULL SUBMISSION')
    expect(JSON.stringify(request.messages)).toContain('require measurements and discuss limitations')
  }
  const notificationClose = page.getByRole('button', { name: 'Close notification', exact: true })
  if (await notificationClose.isVisible()) await notificationClose.click()
  const toolbar = page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).locator('..')
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to Dark Mode', exact: true }).click()
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await toolbar.scrollIntoViewIfNeeded()
      const fits = await toolbar.evaluate(element => {
        const button = element.querySelector('button').getBoundingClientRect()
        return button.left >= 0 && button.right <= window.innerWidth
      })
      expect(fits).toBe(true)
      await toolbar.screenshot({ animations: 'disabled', path: `/tmp/all-headings-${theme}-${width}.png` })
    }
  }
  await page.getByRole('button', { name: /Save Student Data/ }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('student-evaluation-student-a') || '{}').categoryMarks)).toEqual({ Safety: 8, Other: 9 })
})

test('failed second heading keeps its own mark and selection while the first heading is applied', async ({ page }) => {
  const { requests } = await openMarking(page, { Safety: 8, Other: 11 })
  await paragraphCheckbox(page, 'Limited evidence.').check()
  await paragraphCheckbox(page, 'Missing supporting evidence.').check()
  const safety = page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })
  const other = page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })
  await safety.fill('2')
  await other.fill('3')
  await page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).click()
  const failures = page.getByRole('alert', { name: 'Headings not marked' })
  await expect(failures).toContainText('Other:')
  await expect(failures).not.toContainText('Safety:')
  expect(requests).toHaveLength(2)
  await expect(safety).toHaveValue('8')
  await expect(paragraphCheckbox(page, 'Strong measured evidence.')).toBeChecked()
  await expect(paragraphCheckbox(page, 'Limited evidence.')).not.toBeChecked()
  await expect(other).toHaveValue('3')
  await expect(paragraphCheckbox(page, 'Missing supporting evidence.')).toBeChecked()
  await expect(paragraphCheckbox(page, 'Independent feedback.')).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Why this mark?', exact: true })).toHaveCount(1)
})

test('bulk marking does not overwrite a manual edit while results are pending', async ({ page }) => {
  const { release, requestReceived } = await openMarking(page, { Safety: 8, Other: 9 }, true)
  await page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).click()
  await requestReceived
  const mark = page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })
  await mark.fill('4')
  release()
  await expect(page.getByText(/changed during marking/)).toBeVisible()
  await expect(mark).toHaveValue('4')
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('')
})

test('bulk marking does not apply results after leaving the student', async ({ page }) => {
  const { release, requestReceived } = await openMarking(page, { Safety: 8, Other: 9 }, true)
  await page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).click()
  await requestReceived
  await page.locator('.app-sidebar-column').getByRole('button', { name: /Back to Assessments/ }).click()
  release()
  await page.getByRole('button', { name: /Open Feedback/ }).click()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('')
  await expect(page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })).toHaveValue('')
})

test('bulk marking rejects results when an unselected matching paragraph was deleted between heading responses', async ({ page }) => {
  const { release, requestReceived, requests } = await openMarking(page, { Safety: 8, Other: 9 }, 'Other')
  await page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true }).fill('2')
  await page.getByRole('spinbutton', { name: 'Marks for Other', exact: true }).fill('3')
  await page.getByRole('button', { name: 'Assign marks to all headings', exact: true }).click()
  await requestReceived
  expect(requests).toHaveLength(2)
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('2')
  await page.locator('.paragraph-item').filter({ hasText: 'Strong measured evidence.' }).getByRole('button', { name: 'Delete paragraph', exact: true }).click()
  await expect(page.locator('.paragraph-item').filter({ hasText: 'Strong measured evidence.' })).toHaveCount(0)
  await expect(page.getByText(/Assessment settings saved\. Paragraph data/)).toBeVisible()
  release()
  await expect(page.getByText(/changed during marking/)).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('2')
  await expect(page.getByRole('spinbutton', { name: 'Marks for Other', exact: true })).toHaveValue('3')
  await expect(paragraphCheckbox(page, 'Independent feedback.')).not.toBeChecked()
})

for (const mark of [0, 8]) {
  test(`rejects a missing mandatory rationale for ${mark} marks`, async ({ page }) => {
    await openMarking(page, mark, false, false, '   ')
    const input = page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })
    await input.fill('3')
    await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
    await expect(page.getByRole('alert', { name: 'Headings not marked' })).toContainText(/rationale and explanation of gaps are mandatory/)
    await expect(input).toHaveValue('3')
    await expect(page.getByRole('region', { name: 'Mark rationale for Safety', exact: true })).toHaveCount(0)
  })
}


test('RAG comment request includes allocated zero mark and saved rationale', async ({ page }) => {
  await openMarking(page, 0)
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('0')
  await page.unroute('https://api.openai.com/**')
  let prompt = ''
  await page.route('https://api.openai.com/**', async route => {
    const body = route.request().postDataJSON()
    if (route.request().url().includes('/embeddings')) {
      await route.fulfill({ json: { data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, index) => ({ index, embedding: [1, 0, 0] })) } })
      return
    }
    prompt = JSON.stringify(body.messages)
    await route.fulfill({ json: { choices: [{ message: { content: 'The evidence does not meet the criterion. Explain the measurement method to improve.' } }] } })
  })
  const card = page.locator('.card.border-start').filter({ has: page.getByRole('heading', { name: 'Safety', exact: true }) })
  await card.getByRole('button', { name: /Improve with RAG/ }).click()
  await expect.poll(() => prompt).toContain('Allocated mark: 0 / 10')
  expect(prompt).toContain('Saved rationale:')
  expect(prompt).toContain('Measured response time: 2 ms')
  expect(prompt).toContain('Preserve the allocated mark')
  expect(prompt).toContain('END OF FULL SUBMISSION')
  await expect(card.locator('textarea').first()).toHaveValue(/The evidence does not meet/)
  await expect(page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })).toHaveValue('0')
})

test('student save confirms unfinished paragraphs and preserves drafts', async ({ page }) => {
  await openMarking(page, 8)
  const draft = page.locator('#quick-add-Safety')
  await draft.fill('Unfinished feedback draft')
  const save = page.locator('.app-sidebar-column').getByRole('button', { name: /Save Student Data/ })
  page.once('dialog', async dialog => {
    expect(dialog.message()).toContain('without adding all paragraphs')
    await dialog.dismiss()
  })
  await save.click()
  await expect(draft).toHaveValue('Unfinished feedback draft')
  page.once('dialog', dialog => dialog.accept())
  await save.click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('student-evaluation-student-a'))?.quickAddText?.Safety)).toBe('Unfinished feedback draft')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('student-evaluation-student-a')))
  expect(saved.paragraphs.some(p => p.text.includes('Unfinished feedback draft'))).toBe(false)
  await expect(draft).toHaveValue('Unfinished feedback draft')
})

test('clear marks confirms and keeps comment drafts unchanged', async ({ page }) => {
  await openMarking(page, 8)
  const mark = page.getByRole('spinbutton', { name: 'Marks for Safety', exact: true })
  await mark.fill('8')
  const draft = page.locator('#quick-add-Safety')
  await draft.fill('Keep this draft')
  const clear = page.getByRole('button', { name: 'Clear all marks input boxes', exact: true })
  page.once('dialog', dialog => dialog.dismiss())
  await clear.click()
  await expect(mark).toHaveValue('8')
  page.once('dialog', dialog => dialog.accept())
  await clear.click()
  await expect(mark).toHaveValue('')
  await expect(draft).toHaveValue('Keep this draft')
  await expect(page.getByRole('button', { name: 'Clear all RAG comments text boxes', exact: true })).toBeVisible()
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await clear.locator('..').screenshot({ path: `/tmp/clear-student-boxes-${width}.png` })
  }
})

test('student PPTX upload reads slide order, tables, notes and images', async ({ page }) => {
  const { requestReceived } = await openMarking(page, 8)
  const zip = new JSZip()
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  zip.file('ppt/presentation.xml', `<p:presentation xmlns:p="urn:p" xmlns:r="${ns}"><p:sldIdLst><p:sldId r:id="second"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>`)
  zip.file('ppt/_rels/presentation.xml.rels', `<Relationships><Relationship Id="first" Type="${ns}/slide" Target="slides/slide1.xml"/><Relationship Id="second" Type="${ns}/slide" Target="slides/slide2.xml"/></Relationships>`)
  const slide = text => `<p:sld xmlns:p="urn:p" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`
  zip.file('ppt/slides/slide1.xml', slide('Final slide evidence'))
  zip.file('ppt/slides/slide2.xml', slide('First slide evidence').replace('</p:sld>', '<a:tbl><a:tr><a:tc><a:p><a:r><a:t>Table cell evidence</a:t></a:r></a:p></a:tc></a:tr></a:tbl></p:sld>'))
  zip.file('ppt/slides/_rels/slide2.xml.rels', `<Relationships><Relationship Id="notes" Type="${ns}/notesSlide" Target="../notesSlides/notesSlide2.xml"/><Relationship Id="image" Type="${ns}/image" Target="../media/image1.png"/></Relationships>`)
  zip.file('ppt/notesSlides/notesSlide2.xml', slide('Speaker note evidence'))
  zip.file('ppt/media/image1.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', { base64: true })
  await expect(page.locator('#studentDocumentUpload')).toHaveAttribute('accept', /\.pptx/)
  await page.locator('#studentDocumentUpload').setInputFiles({
    name: 'evidence.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  })
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('student-evaluation-student-a'))?.studentSubmissionDocuments?.[0])
  await expect.poll(async () => (await read())?.extractedText).toContain('Speaker note evidence')
  const document = await read()
  expect(document.extractedText).toContain('Table cell evidence')
  expect(document.extractedText.indexOf('First slide evidence')).toBeLessThan(document.extractedText.indexOf('Final slide evidence'))
  expect(document.images).toHaveLength(1)
  expect(document.images[0].mimeType).toBe('image/png')
  expect(document.extractionError).toBeUndefined()
  await page.getByRole('button', { name: 'Assign marks for Safety', exact: true }).click()
  const request = await requestReceived
  expect(JSON.stringify(request.messages)).toContain('Final slide evidence')
  expect(JSON.stringify(request.messages)).toContain('Speaker note evidence')
})
