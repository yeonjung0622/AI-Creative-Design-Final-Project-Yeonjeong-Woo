let pdfModule, openedPDF;

export function getPDF(blob) {
  if (openedPDF?.blob === blob) return openedPDF.promise;
  const previous = openedPDF;
  if (previous) previous.promise.then(pdf => pdf.destroy()).catch(() => {});
  pdfModule ??= import('./assets/pdfjs/pdf.min.mjs');
  const job = {blob};
  job.promise = (async () => {
    const lib = await pdfModule;
    const base = new URL('./assets/pdfjs/', import.meta.url);
    lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href;
    return lib.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: base.href + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base.href + 'standard_fonts/', wasmUrl: base.href + 'wasm/',
      iccUrl: base.href + 'iccs/', isEvalSupported: false, enableXfa: false
    }).promise;
  })().catch(error => {
    if (openedPDF === job) openedPDF = undefined;
    throw error;
  });
  openedPDF = job;
  return job.promise;
}
