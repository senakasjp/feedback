// File types a student upload can extract text from. Shared by the file and folder pickers.
export const STUDENT_UPLOAD_ACCEPT = '.docx,.pptx,.txt,.md,.html,.htm,.csv,.json'

const SUPPORTED = new RegExp(`(${STUDENT_UPLOAD_ACCEPT.split(',').map(ext => `\\${ext}`).join('|')})$`, 'i')
const MEDIA = /\.(mp4|mov|m4v|avi|mkv|webm|wmv|flv|mpg|mpeg|3gp|mp3|m4a|wav|aac|ogg|oga|flac|wma|aiff?|opus)$/i

// Audio or video: its content is never uploaded, only its path is recorded.
export function isStudentMediaFile(file) {
	const type = String(file?.type || '')
	return type.startsWith('video/') || type.startsWith('audio/') || MEDIA.test(String(file?.name || ''))
}

// Path inside the picked folder, or the bare name for a single-file pick.
export function getStudentUploadPath(file) {
	return String(file?.webkitRelativePath || file?.name || '')
}

// A folder pick ignores `accept`, so it brings hidden files (.DS_Store, ~$lock files) and
// unrelated types. Keep supported files and PDFs (the caller explains why PDFs are refused),
// list audio and video as path-only media, and skip the rest.
export function filterStudentUploadFiles(files) {
	const kept = []
	const media = []
	const skipped = []
	for (const file of files) {
		const name = String(file?.name || '')
		const isHidden = name.startsWith('.') || name.startsWith('~$')
		if (isHidden) skipped.push(file)
		else if (isStudentMediaFile(file)) media.push(file)
		else if (SUPPORTED.test(name) || /\.pdf$/i.test(name)) kept.push(file)
		else skipped.push(file)
	}
	return { kept, media, skipped }
}
