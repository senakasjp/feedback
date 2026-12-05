import assert from 'node:assert/strict'
import { buildPointFormHtml, LIST_MARKER } from '../src/utils/pdfPointForm.js'

// The comment from the report: unmarked "Strengths" / "To improve" lines must stay plain.
const comment = [
	'1. Prioritisation, control selection and design:',
	'Strengths',
	'• Clear ranking (9.8, 8.6, 9.1)',
	'• Costs (NZ$49,000) within the A.6 limits',
	'To improve',
	'- Justify the Domain 3 boundary'
].join('\n')

assert.equal(buildPointFormHtml(comment), [
	'<p class="pdf-point-heading">1. Prioritisation, control selection and design:</p>',
	'<p class="pdf-point-text">Strengths</p>',
	'<ul class="pdf-points"><li>Clear ranking (9.8, 8.6, 9.1)</li><li>Costs (NZ$49,000) within the A.6 limits</li></ul>',
	'<p class="pdf-point-text">To improve</p>',
	'<ul class="pdf-points"><li>Justify the Domain 3 boundary</li></ul>'
].join(''))

// Real HTML list items keep their bullets even though they carry no typed marker.
assert.equal(buildPointFormHtml('<ul><li>First</li><li>Second</li></ul>'), '<ul class="pdf-points"><li>First</li><li>Second</li></ul>')

// A colon line is a heading only when it names a real category.
const isCategory = name => name === '1. Prioritisation, control selection and design'
assert.equal(
	buildPointFormHtml('1. Prioritisation, control selection and design: [8 MARKS]\nStrengths:\n• Clear ranking\nTo improve:\n• Justify the boundary', isCategory),
	[
		'<p class="pdf-point-heading">1. Prioritisation, control selection and design: [8 MARKS]</p>',
		'<p class="pdf-point-text">Strengths:</p>',
		'<ul class="pdf-points"><li>Clear ranking</li></ul>',
		'<p class="pdf-point-text">To improve:</p>',
		'<ul class="pdf-points"><li>Justify the boundary</li></ul>'
	].join('')
)

// The marker rule shared with the plain-text PDF path.
assert.ok(LIST_MARKER.test('• point'))
assert.ok(LIST_MARKER.test('2. point'))
assert.ok(!LIST_MARKER.test('Strengths'))
assert.ok(!LIST_MARKER.test('NZ$49,000 is within budget'))
console.log('pdfPointForm: ok')
