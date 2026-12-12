// @gfx/zopfli is an emscripten build: its loader reads __dirname at module
// init (the wasm binary is embedded as base64, so the value is only a file
// resolution hint that is never followed in Node). Define it in the global
// scope before the zopfli module evaluates, so the ESM CLI bundle can run it
// without a CJS __dirname. Imported before any use of the compressor.
if (typeof globalThis.__dirname !== 'string') globalThis.__dirname = ''
