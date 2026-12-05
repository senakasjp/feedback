import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

// A comment typed with sub-labels: only the "•" lines are points, and "Strengths:" / "To improve:"
// are part of the Project feedback, not category headings.
const comment = 'Project: Strengths:\n• Strong implementation with clear tests.\nTo improve:\n• Add load testing evidence.'

test('PDF prints only marked lines as bullets and keeps colon lines inside the category', async ({ page }) => {
  await page.addInitScript(comment => {
    localStorage.clear()
    localStorage.setItem('feedback-subjects', JSON.stringify({ subjects: [{ id: 's', name: 'PDF Format QA', assessments: [{
      id: 'a', name: 'Format check', totalMarks: 10, topics: [], knowledgeAreas: [],
      categories: [{ id: 'project', name: 'Project', allocatedMarks: 10, markingMode: 'percentage' }]
    }] }], students: [{ id: 'student', name: 'Synthetic Student', displayName: 'Synthetic Student' }], percentageRanges: [] }))
    localStorage.setItem('feedback-assessment-s-a', JSON.stringify({ paragraphs: [{ id: 'c', text: comment, color: 'green', _source: 'assignment' }], selectedParagraphs: [], categoryMarks: {} }))
    localStorage.setItem('feedback-navigation-state-v1', JSON.stringify({ view: 'subjects' }))
  }, comment)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open subject PDF Format QA', exact: true }).click()
  await page.getByRole('button', { name: /Open Feedback/ }).click()
  await page.getByRole('button', { name: 'Student:', exact: true }).click()
  await page.getByRole('button', { name: /Synthetic Student/ }).click()
  await page.locator('.paragraph-item').filter({ hasText: 'Strong implementation' }).getByRole('checkbox').check()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: /Print to Download/ }).click()
  const download = await downloaded
  expect(await download.failure()).toBeNull()

  const pdf = await getDocument({ data: new Uint8Array(await readFile(await download.path())), useSystemFonts: true }).promise
  const items = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent()
    items.push(...content.items.filter(item => item.str.trim()).map(item => ({ text: item.str.trim(), x: Math.round(item.transform[4]), font: item.fontName })))
  }
  const find = text => items.find(item => item.text === text)
  const header = items.find(item => item.text.startsWith('Project:'))
  expect(header, JSON.stringify(items)).toBeTruthy()

  // Two typed points -> two bullets, drawn with a hanging indent.
  expect(items.filter(item => item.text === '•')).toHaveLength(2)
  expect(find('Strong implementation with clear tests.').x).toBeGreaterThan(header.x)
  // The colon lines print plain, at the margin, in the body font rather than the heading font.
  for (const label of ['Strengths:', 'To improve:']) {
    expect(find(label), label).toBeTruthy()
    expect(find(label).x).toBe(header.x)
    expect(find(label).font).not.toBe(header.font)
  }
})
