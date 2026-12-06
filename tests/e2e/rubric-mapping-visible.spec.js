import { test, expect } from '@playwright/test'

test('row and colour band mapping tables show without opening the HTML box', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear()
    const rubricHtml = '<table><thead><tr><th>Task</th><th>Excellent</th><th>Poor</th></tr></thead><tbody><tr><th>Project</th><td>Strong.</td><td>None.</td></tr></tbody></table>'
    localStorage.setItem('feedback-subjects', JSON.stringify({ subjects: [{ id: 's', name: 'Mapping QA', assessments: [{
      id: 'a', name: 'Mapping', totalMarks: 10, rubricHtml, topics: [], knowledgeAreas: [],
      categories: [{ id: 'project', name: 'Project', allocatedMarks: 10, markingMode: 'percentage' }]
    }] }], students: [], percentageRanges: [] }))
    localStorage.setItem('feedback-assessment-s-a', JSON.stringify({ rubricHtml, paragraphs: [], selectedParagraphs: [], categoryMarks: {} }))
    localStorage.setItem('feedback-navigation-state-v1', JSON.stringify({ view: 'subjects' }))
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open subject Mapping QA', exact: true }).click()
  await page.getByRole('button', { name: /Open Feedback/ }).click()
  await page.locator('.feedback-tab-bar').getByRole('button', { name: /Settings/ }).click()
  await expect(page.locator('#assessmentHtmlInput')).toHaveCount(0)
  await expect(page.getByText('Match table rows to categories', { exact: true })).toBeVisible()
  await expect(page.getByText('Map colour bands to rubric columns', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Category for Project' })).toBeVisible()
})
