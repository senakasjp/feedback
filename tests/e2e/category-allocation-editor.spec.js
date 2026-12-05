import { test, expect } from '@playwright/test'

const WARNING = 'Check allocation: category maxima do not match the assessment total.'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('allocation-editor-seeded')) return
    localStorage.setItem('feedback-subjects', JSON.stringify({
      subjects: [{ id: 's', name: 'Allocation QA', assessments: [{
        id: 'a', name: 'Assessment A', totalMarks: 50, topics: [], knowledgeAreas: [],
        categories: [
          { id: 'c1', name: 'Analysis', allocatedMarks: 20, markingMode: 'percentage' },
          { id: 'c2', name: 'Evidence', allocatedMarks: 20, markingMode: 'percentage' }
        ]
      }] }], students: [], percentageRanges: []
    }))
    localStorage.setItem('allocation-editor-seeded', 'true')
    localStorage.setItem('feedback-navigation-state-v1', JSON.stringify({ view: 'subjects' }))
  })
})

const open = async page => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open subject Allocation QA', exact: true }).click()
  await page.getByRole('button', { name: /Open Feedback/ }).first().click()
}
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('feedback-subjects')).subjects[0].assessments[0])

test('mismatch warning lets each category maximum be fixed in place', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await open(page)
  const alert = page.getByRole('alert').filter({ hasText: WARNING })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('row', { name: /Sum \/ Total Marks/ })).toContainText('40 / 50')

  const evidence = alert.getByLabel('Maximum marks for Evidence')
  await evidence.fill('30')
  await evidence.press('Tab')
  await expect(alert).toBeHidden()
  await expect.poll(async () => (await saved(page)).categories[1].allocatedMarks).toBe(30)
  expect(errors).toEqual([])
})

test('mismatch warning can set Total Marks to the category sum', async ({ page }) => {
  await open(page)
  const alert = page.getByRole('alert').filter({ hasText: WARNING })
  await alert.getByRole('button', { name: 'Set Total Marks to 40' }).click()
  await expect(alert).toBeHidden()
  await expect(page.locator('#total-marks-input')).toHaveValue('40')
  await expect.poll(async () => (await saved(page)).totalMarks).toBe(40)
})
