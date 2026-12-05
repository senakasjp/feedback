import assert from 'node:assert/strict'
import { filterStudentUploadFiles, getStudentUploadPath } from '../src/utils/studentUploadFiles.js'

const files = [
	{ name: 'Report.DOCX' },
	{ name: 'slides.pptx' },
	{ name: 'notes.md' },
	{ name: 'scan.pdf' },
	{ name: '.DS_Store' },
	{ name: '~$Report.docx' },
	{ name: 'photo.jpg' },
	{ name: 'data.CSV' },
	{ name: 'demo.MOV', webkitRelativePath: 'Alice/videos/demo.MOV' },
	{ name: 'viva.m4a' },
	{ name: 'clip', type: 'video/mp4' }
]
const { kept, media, skipped } = filterStudentUploadFiles(files)

assert.deepEqual(kept.map(f => f.name), ['Report.DOCX', 'slides.pptx', 'notes.md', 'scan.pdf', 'data.CSV'])
assert.deepEqual(media.map(f => f.name), ['demo.MOV', 'viva.m4a', 'clip'])
assert.deepEqual(skipped.map(f => f.name), ['.DS_Store', '~$Report.docx', 'photo.jpg'])
assert.equal(getStudentUploadPath(media[0]), 'Alice/videos/demo.MOV')
assert.equal(getStudentUploadPath(media[1]), 'viva.m4a')
console.log('studentUploadFiles: ok')

const { rememberMediaFile, getMediaFile, isAudioDocument } = await import('../src/utils/mediaSession.js')
assert.equal(isAudioDocument({ name: 'viva.M4A' }), true)
assert.equal(isAudioDocument({ name: 'clip', mimeType: 'audio/mpeg' }), true)
assert.equal(isAudioDocument({ name: 'demo.mov', mimeType: 'video/quicktime' }), false)
const clip = { name: 'demo.mov' }
rememberMediaFile('student-1', clip)
assert.equal(getMediaFile('student-1'), clip)
assert.equal(getMediaFile('missing'), null)
console.log('mediaSession: ok')
