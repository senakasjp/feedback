// Checks that the coloured PDF path keeps "Strengths:" and "Reasons for mark deductions:" as
// sub-headings under their category, with their colour, instead of turning them into categories.
// Run with: node tests/feedbackPointFormHtml.check.mjs
import assert from 'node:assert/strict'
import { buildFeedbackPointFormHtml } from '../src/utils/feedbackPointFormHtml.js'
import { bulletiseFeedbackPoints } from '../src/utils/helpers.js'

const text = [
  'Software and control (LO1 and LO3)40 Marks:',
  '<span style="color:#198754;"><strong>Strengths:</strong></span>',
  '• One launch file starts the arm driver.',
  '• The program retries when it is more than 10 mm off:',
  '<span style="color:#dc3545;"><strong>Reasons for mark deductions:</strong></span>',
  '• The report explains a different message type.',
  '',
  'Viva (LO1, LO2 and LO3)20 Marks: [15 MARKS]',
  'Strengths:',
  '• Answers matched the code.'
].join('\n')

const categories = new Set(['software and control (lo1 and lo3)40 marks', 'viva (lo1, lo2 and lo3)20 marks'])
const html = buildFeedbackPointFormHtml(text, categories)

const count = (re) => (html.match(re) || []).length
assert.equal(count(/class="pdf-point-heading"/g), 2, 'only the two categories are main headings')
assert.equal(count(/class="pdf-point-subheading"/g), 3, 'Strengths and Reasons lines are sub-headings')
assert.ok(html.includes('<p class="pdf-point-subheading"><span style="color:#198754;"><strong>Strengths:</strong></span></p>'), 'sub-heading keeps its colour')
assert.ok(html.includes('<li>The program retries when it is more than 10 mm off:</li>'), 'a bullet ending in ":" stays a bullet')
assert.ok(html.includes('<p class="pdf-point-heading">Viva (LO1, LO2 and LO3)20 Marks: [15 MARKS]</p>'), 'category with marks stays a main heading')
assert.equal(count(/<li>/g), 4)

// <em> labels: no bullet, even when one was stored in front; italics kept inside a point.
const emText = [
  'Viva (LO1, LO2 and LO3)20 Marks:',
  '<em>Strengths:</em>',
  '• Answers were <em>clear</em>.',
  '• <em>Reasons for mark deductions:</em>',
  '• One answer did not match the code.'
].join('\n')
const emHtml = buildFeedbackPointFormHtml(emText, categories, (name) => name.startsWith('Viva'))
assert.ok(!emHtml.includes('pdf-point-heading'), 'a category the table covers prints no heading')
assert.ok(emHtml.includes('<p class="pdf-point-subheading"><em>Strengths:</em></p>'))
assert.ok(emHtml.includes('<p class="pdf-point-subheading"><em>Reasons for mark deductions:</em></p>'), 'stored bullet before <em> is dropped')
assert.ok(emHtml.includes('<li>Answers were <em>clear</em>.</li>'), 'italics inside a point survive')

assert.equal(
  bulletiseFeedbackPoints('<em>Strengths:</em>\nGood work\n- <em>Reasons for mark deductions:</em>\nMissing log'),
  '<em>Strengths:</em>\n• Good work\n<em>Reasons for mark deductions:</em>\n• Missing log'
)

console.log('feedbackPointFormHtml: all checks passed')
