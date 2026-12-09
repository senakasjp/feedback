// Point form for the formatted (coloured) PDF path. The feedback arrives as flat lines: a category
// heading ending with ":" and then the paragraph's lines. Inside a paragraph, a short label line
// such as "Strengths:" or "Reasons for mark deductions:" is a sub-heading, not a new category, so
// only names in categoryNames become main headings. Sub-headings keep their own markup (colour).
const LIST_MARKER = /^(?:[•▪◦‣·*]+|[-–—])\s+/
const HEADING = /^(.+?):(?:\s*\[(.+?)\])?$/

const escapeText = (text) => String(text || '')
	.replace(/&/g, '&amp;')
	.replace(/</g, '&lt;')
	.replace(/>/g, '&gt;')

export function buildFeedbackPointFormHtml(value, categoryNames = new Set(), isCategoryHidden = () => false) {
	const flattened = String(value || '')
		.replace(/<\/(p|div|li)>/gi, '\n')
		.replace(/<(p|div|li)\b[^>]*>/gi, '\n')
		.replace(/<\/?(ul|ol)\b[^>]*>/gi, '')
	const out = []
	let listOpen = false
	const closeList = () => {
		if (listOpen) {
			out.push('</ul>')
			listOpen = false
		}
	}
	flattened.split('\n').forEach((rawLine) => {
		const plain = rawLine
			.replace(/<br\s*\/?>/gi, ' ')
			.replace(/<[^>]*>/g, '')
			.replace(/&nbsp;/gi, ' ')
			.replace(/&amp;/gi, '&')
			.trim()
		if (!plain) {
			closeList()
			return
		}
		const body = rawLine.trim().replace(LIST_MARKER, '')
		// A line that starts with <em> is a label the assessor wrote, never a bullet point.
		const startsWithEm = /^<em\b/i.test(body)
		const heading = LIST_MARKER.test(plain) && !startsWithEm ? null : plain.replace(LIST_MARKER, '').match(HEADING)
		if (heading && !startsWithEm && categoryNames.has(heading[1].trim().toLowerCase())) {
			closeList()
			if (!isCategoryHidden(heading[1].trim())) out.push(`<p class="pdf-point-heading">${escapeText(plain)}</p>`)
			return
		}
		if (heading || startsWithEm) {
			closeList()
			out.push(`<p class="${heading ? 'pdf-point-subheading' : 'pdf-point-label'}">${body}</p>`)
			return
		}
		if (!listOpen) {
			out.push('<ul class="pdf-points">')
			listOpen = true
		}
		out.push(`<li>${rawLine.trim().replace(LIST_MARKER, '')}</li>`)
	})
	closeList()
	return out.join('')
}
