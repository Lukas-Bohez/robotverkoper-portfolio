/** Offers a file to the person as a download (the browser puts it in the downloads folder) */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Not at once: some browsers start the download a moment later
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
