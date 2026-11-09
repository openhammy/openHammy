/** Hands `bytes` to the browser as a file to save, named `fileName`. Nothing leaves the page: the file is made here and saved by the browser. */
export function downloadBytes(bytes: Uint8Array, fileName: string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  // The browser has started the save by the time the click returns; give it a moment before letting go of the data.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
