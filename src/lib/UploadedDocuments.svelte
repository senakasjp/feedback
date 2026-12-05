<script>
  import { onDestroy } from 'svelte'
  import { invoke } from '@tauri-apps/api/core'
  let active = true
  onDestroy(() => { active = false })
  import DocxDocument from './DocxDocument.svelte'
  import { readDocxSource, renderDocxSource } from '../utils/docxPreview.js'
  import { getMediaFile, isAudioDocument } from '../utils/mediaSession.js'
  let { assessmentDocuments = [], studentDocuments = [], studentName = '', hasStudent = false, getDocumentTypeLabel, onAttachOriginal } = $props()
  const MEDIA_SCOPE = 'Student media (path only)'
  let selectedKey = $state('')
  let opening = $state(false)
  let openError = $state('')
  async function openInDefaultApp() {
    const source = selected?.document.docxBase64
    if (!source || opening) return
    opening = true
    openError = ''
    try {
      await invoke('open_uploaded_docx', { data: Array.from(atob(source), character => character.charCodeAt(0)) })
    } catch (error) {
      openError = 'Could not open the file in its default app: ' + String(error)
    } finally {
      opening = false
    }
  }
  let attaching = $state(false)
  let attachError = $state('')
  async function attachOriginal(event) {
    const file = event.currentTarget.files?.[0]
    const target = selected
    if (!file || !target) return
    attachError = ''
    if (file.name.toLowerCase() !== target.document.name.toLowerCase()) {
      attachError = `Choose the original file named ${target.document.name}.`
      return
    }
    attaching = true
    try {
      const source = await readDocxSource(file)
      await renderDocxSource(source)
      if (!active) return
      await onAttachOriginal(target.document.id, target.scope === 'Student upload' ? 'student' : 'assessment', source)
    } catch (error) {
      attachError = error.message
    } finally {
      attaching = false
    }
  }
  const documents = $derived([
    ...assessmentDocuments.filter(document => /\.docx$/i.test(document.name || '')).map(document => ({ document, key: `assessment:${document.id}`, scope: 'Assessment reference' })),
    ...(hasStudent ? studentDocuments.filter(document => !document.pathOnly && /\.docx$/i.test(document.name || '')).map(document => ({ document, key: `student:${document.id}`, scope: 'Student upload' })) : []),
    ...(hasStudent ? studentDocuments.filter(document => document.pathOnly).map(document => ({ document, key: `media:${document.id}`, scope: MEDIA_SCOPE })) : [])
  ])
  const selected = $derived(documents.find(item => item.key === selectedKey) ?? documents[0])

  // Media plays from the user's own file through a temporary blob URL. Nothing is stored.
  let located = $state({})
  let mediaUrl = $state('')
  let mediaError = $state('')
  $effect(() => {
    const document = selected?.document
    const file = document?.pathOnly ? (located[document.id] || getMediaFile(document.id)) : null
    mediaError = ''
    if (!file) { mediaUrl = ''; return }
    const url = URL.createObjectURL(file)
    mediaUrl = url
    return () => URL.revokeObjectURL(url)
  })
  function locateMedia(event) {
    const file = event.currentTarget.files?.[0]
    const target = selected?.document
    if (!file || !target) return
    if (file.name.toLowerCase() !== target.name.toLowerCase()) {
      mediaError = `Choose the file named ${target.name}.`
      return
    }
    located = { ...located, [target.id]: file }
  }
</script>

<section class="card document-viewer" aria-label="DOCX viewer">
  <div class="card-header">
    <h2 class="card-title h5 mb-0">DOCX viewer</h2>
  </div>
  <div class="card-body">
    <p class="text-muted">View the original DOCX with its page sizes, margins, formatting, tables, headers, and images. Complex Word layouts may render differently.</p>
    {#if !hasStudent}
      <p class="text-muted small">Select a student to view their uploaded files alongside the assessment references.</p>
    {:else}
      <p class="small">Student: <strong>{studentName}</strong></p>
    {/if}
    {#if documents.length === 0}
      <p class="mb-0">No uploaded DOCX documents yet. Add assessment references in Settings or student files in Enter Data.</p>
    {:else}
      <label for="uploaded-document-select" class="form-label fw-semibold">Choose a document</label>
      <select id="uploaded-document-select" class="form-select mb-3" value={selected?.key} disabled={attaching} onchange={event => { selectedKey = event.currentTarget.value; attachError = '' }}>
        {#each ['Assessment reference', 'Student upload', MEDIA_SCOPE] as scope}
          {#if documents.some(item => item.scope === scope)}
            <optgroup label={scope}>
              {#each documents.filter(item => item.scope === scope) as item (item.key)}
                <option value={item.key}>{item.document.name}</option>
              {/each}
            </optgroup>
          {/if}
        {/each}
      </select>
      {#if selected}
        <article aria-label={`Content of ${selected.document.name}`}>
          <h3 class="h5 document-name">{selected.document.name}</h3>
          <p class="small text-muted">{selected.scope} · {getDocumentTypeLabel(selected.document.documentType, selected.scope === 'Assessment reference' ? 'assessment' : 'student')}</p>
          {#if selected.document.path}<p class="small document-name">Path: <code>{selected.document.path}</code></p>{/if}
          {#if selected.document.pathOnly}
            <p><i class="bi bi-film me-1" aria-hidden="true"></i>Audio or video file. Its content was not uploaded, only its path was recorded.</p>
            {#if mediaUrl}
              {#if isAudioDocument(selected.document)}
                <audio class="w-100" controls src={mediaUrl} onerror={() => { mediaError = 'This format cannot play here. Open it from its folder instead.' }}></audio>
              {:else}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video class="media-player" controls src={mediaUrl} onerror={() => { mediaError = 'This format cannot play here. Open it from its folder instead.' }}></video>
              {/if}
            {:else}
              <label for="locate-media" class="form-label fw-semibold">Choose the file to play</label>
              <input id="locate-media" type="file" class="form-control" accept="audio/*,video/*" onchange={locateMedia} />
              <p class="small text-muted mt-1">The file plays from your disk and is not saved in the app.</p>
            {/if}
            {#if mediaError}<p role="alert" class="text-danger mt-2">{mediaError}</p>{/if}
          {:else if selected.document.docxBase64}
            <button type="button" class="btn btn-outline-primary btn-sm mb-2" onclick={openInDefaultApp} disabled={opening}>
              <i class="bi bi-box-arrow-up-right me-1" aria-hidden="true"></i>{opening ? 'Opening…' : 'Open in default app'}
            </button>
            <p class="small text-muted">Opens a temporary copy. Changes in the external app do not update this upload.</p>
            {#if openError}<p role="alert" class="text-danger">{openError}</p>{/if}
            <DocxDocument source={selected.document.docxBase64} name={selected.document.name} />
          {:else}
            <p>The original Word file was not retained with this older upload. Choose it once below to view and save the actual document.</p>
            <label for="attach-original-docx" class="form-label fw-semibold">Attach original DOCX</label>
            <input id="attach-original-docx" type="file" class="form-control" accept=".docx" disabled={attaching} onchange={attachOriginal} />
            {#if attaching}<p role="status" class="mt-2">Opening and saving original document…</p>{/if}
            {#if attachError}<p role="alert" class="text-danger mt-2">{attachError}</p>{/if}
          {/if}
        </article>
      {/if}
    {/if}
  </div>
</section>

<style>
  .document-viewer { min-width: 0; }
  .media-player { width: 100%; max-height: 70vh; background: #000; border-radius: var(--ui-radius-sm); }
  .document-name, .document-text { overflow-wrap: anywhere; }
  .document-text {
    white-space: pre-wrap;
    background: var(--ui-soft);
    color: var(--ui-ink);
    border: 1px solid var(--ui-border);
    border-radius: var(--ui-radius-sm);
    padding: var(--ui-space-4);
    line-height: 1.55;
  }

</style>
