import { test, expect } from '@playwright/test'

test('add paragraph form keeps the colour picker and drops the Category Type box', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    if (localStorage.getItem('add-paragraph-form-seeded')) return
    localStorage.setItem('feedback-subjects', JSON.stringify({
      subjects: [{ id: 's', name: 'Paragraph QA', assessments: [{
        id: 'a', name: 'Assessment A', totalMarks: 20, topics: [], knowledgeAreas: [],
        categories: [{ id: 'c1', name: 'Analysis', allocatedMarks: 20, markingMode: 'none' }]
      }] }], students: [], percentageRanges: []
    }))
    localStorage.setItem('add-paragraph-form-seeded', 'true')
    localStorage.setItem('feedback-navigation-state-v1', JSON.stringify({ view: 'subjects' }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open subject Paragraph QA', exact: true }).click()
  await page.getByRole('button', { name: /Open Feedback/ }).first().click()
  await page.locator('.feedback-tab-bar').getByRole('button', { name: 'Settings' }).click()

  await expect(page.getByText('Category Type:')).toHaveCount(0)
  await page.locator('#categorySelect').selectOption('Analysis')
  const colour = page.locator('#colorSelect')
  await colour.selectOption('red')
  await expect(colour).toHaveValue('red')
  await expect(page.getByText('Only needed for your own comments.')).toBeVisible()
  await expect(page.getByText(/Selected: .*\(/)).toHaveCount(0)
  expect(errors).toEqual([])
})
