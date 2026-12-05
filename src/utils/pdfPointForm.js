// A list marker at the start of a comment line: "• ", "- ", "* ", "1. ", "(a) ".
export const LIST_MARKER = /^(?:[•▪◦‣·*]+|[-–—]|\d{1,2}[.)]|\([a-zA-Z0-9]{1,2}\))\s+/

const escapeText = (text) => String(text || '')
	.replace(/&/g, '&amp;')
	.replace(/</g, '&lt;')
	.replace(/>/g, '&gt;')

// "Category:" or "Category: [8 MARKS]" -> "Category"; anything else -> null.
export function getHeadingName(line) {
	const match = String(line || '').trim().match(/^(.+?):(?:\s*\[(.+?)\])?\s*$/)
	return match ? match[1].trim() || null : null
}

// Builds the PDF feedback HTML from flat comment lines. A line shaped like "Name:" is a heading
// only when isCategory(name) agrees, so a comment line such as "Strengths:" stays plain text.
// Only a line that carries its own list marker (or was an HTML <li>) becomes a bullet, so an
// unmarked line such as "Strengths" prints as plain text, the same as in the comment box.
export function buildPointFormHtml(value, isCategory = () => true) {
	const flattened = String(value || '')
		.replace(/<li\b[^>]*>/gi, '\n• ')
		.replace(/<\/li>/gi, '')
		.replace(/<\/(p|div)>/gi, '\n')
		.replace(/<(p|div)\b[^>]*>/gi, '\n')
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
		const headingName = getHeadingName(plain)
		if (headingName && isCategory(headingName)) {
			closeList()
			out.push(`<p class="pdf-point-heading">${escapeText(plain)}</p>`)
			return
		}
		if (!LIST_MARKER.test(plain)) {
			closeList()
			out.push(`<p class="pdf-point-text">${rawLine.trim()}</p>`)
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
