// shortcut: media files are held in memory for this session only (content is never saved),
// so after a restart the viewer asks the user to choose the file again.
const files = new Map()

export function rememberMediaFile(id, file) {
	files.set(id, file)
}

export function getMediaFile(id) {
	return files.get(id) || null
}

export function isAudioDocument(document) {
	return /^audio\//.test(document?.mimeType || '') || /\.(mp3|m4a|wav|aac|ogg|oga|flac|wma|aiff?|opus)$/i.test(document?.name || '')
}
