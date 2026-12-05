import assert from 'node:assert/strict'
import { filterStudentUploadFiles } from '../src/utils/studentUploadFiles.js'

const names = ['Report.DOCX', 'slides.pptx', 'notes.md', 'scan.pdf', '.DS_Store', '~$Report.docx', 'photo.jpg', 'data.CSV']
const { kept, skipped } = filterStudentUploadFiles(names.map(name => ({ name })))

assert.deepEqual(kept.map(f => f.name), ['Report.DOCX', 'slides.pptx', 'notes.md', 'scan.pdf', 'data.CSV'])
assert.deepEqual(skipped.map(f => f.name), ['.DS_Store', '~$Report.docx', 'photo.jpg'])
console.log('studentUploadFiles: ok')
