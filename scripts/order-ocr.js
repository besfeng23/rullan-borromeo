// Appended only to the locked local Tesseract core and English data at build.
// A fresh worker gets a single bounded page raster. No document URLs, PDF
// objects, uploaded image bytes, configuration strings or prior history enter.
self.onmessage = async ({ data }) => {
  self.onmessage = null;
  try {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 32 || data.byteLength > 12 * 1024 * 1024)
      throw Error();
    const header = new DataView(data);
    const width = header.getUint32(16),
      height = header.getUint32(20);
    if (
      header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452 ||
      !width ||
      !height ||
      width > 2600 ||
      height > 2600 ||
      width * height > 3600000
    )
      throw Error();
    const core = await TesseractCore({ print() {}, printErr() {} });
    const encoded = atob(englishData),
      bytes = new Uint8Array(encoded.length);
    for (let i = 0; i < encoded.length; i++) bytes[i] = encoded.charCodeAt(i);
    const model = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const language = new Uint8Array(await new Response(model).arrayBuffer());
    if (language.length !== englishSize) throw Error();
    core.FS.writeFile("./eng.traineddata", language);
    const api = new core.TessBaseAPI();
    if (api.Init(null, "eng", 1) !== 0) throw Error();
    core.FS.writeFile("/input", new Uint8Array(data));
    if (api.SetImageFile(1, 0) !== 0) throw Error();
    api.SetSourceResolution(180);
    api.SetPageSegMode(3);
    if (api.Recognize(null) < 0) throw Error();
    const text = api.GetUTF8Text().trim(),
      confidence = api.MeanTextConf();
    api.End();
    if (!text || text.length > 16000 || !Number.isFinite(confidence)) throw Error();
    self.postMessage({ text, confidence });
  } catch {
    self.postMessage({ failed: true });
  } finally {
    self.close();
  }
};
