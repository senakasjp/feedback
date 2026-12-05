// File types a student upload can extract text from. Shared by the file and folder pickers.
export const STUDENT_UPLOAD_ACCEPT = '.docx,.pptx,.txt,.md,.html,.htm,.csv,.json'

const SUPPORTED = new RegExp(`(${STUDENT_UPLOAD_ACCEPT.split(',').map(ext => `\\${ext}`).join('|')})$`, 'i')

// A folder pick ignores `accept`, so it brings hidden files (.DS_Store, ~$lock files) and
// unrelated types. Keep supported files and PDFs (the caller explains why PDFs are refused).
export function filterStudentUploadFiles(files) {
	const kept = []
	const skipped = []
	for (const file of files) {
		const name = String(file?.name || '')
		const isHidden = name.startsWith('.') || name.startsWith('~$')
		if (!isHidden && (SUPPORTED.test(name) || /\.pdf$/i.test(name))) kept.push(file)
		else skipped.push(file)
	}
	return { kept, skipped }
}
