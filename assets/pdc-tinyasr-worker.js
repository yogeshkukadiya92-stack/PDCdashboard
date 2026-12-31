// TinyASR file API, using the pinned upstream WebAssembly build.
async function asset(name, compressed = false) {
  const response = await fetch(name, { cache: "force-cache" });
  if (!response.ok) throw new Error("Could not load voice assets");
  if (!compressed) return response.arrayBuffer();
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

let engine;
async function loadEngine() {
  const [wasm, model, vad] = await Promise.all([
    asset("pdc-tinyasr.wasm"),
    asset("pdc-tinyasr-gu.tzf.gz", true),
    asset("pdc-tinyasr-vad.onnx.gz", true),
  ]);
  const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
  const api = instance.exports;
  const bytes = () => new Uint8Array(api.memory.buffer);
  const read = pointer => {
    const memory = bytes();
    return new TextDecoder().decode(memory.subarray(pointer, memory.indexOf(0, pointer)));
  };
  function withBytes(data, use) {
    const pointer = api.tinyasr_alloc(data.byteLength);
    try {
      bytes().set(data, pointer);
      return use(pointer, data.byteLength);
    } finally {
      api.tinyasr_dealloc(pointer, data.byteLength);
    }
  }
  function create(invoke) {
    return withBytes(new Uint8Array(512), (error, size) => {
      const handle = invoke(error, size);
      if (!handle) throw new Error(read(error));
      return handle;
    });
  }
  const models = withBytes(new Uint8Array(model), (modelPtr, modelSize) =>
    withBytes(new Uint8Array(vad), (vadPtr, vadSize) =>
      create((error, size) => api.tinyasr_load(modelPtr, modelSize, vadPtr, vadSize, error, size))));
  return { api, read, withBytes, create, models };
}

function transcribe({ api, read, withBytes, create, models }, pcm) {
  const language = new TextEncoder().encode("gu\0");
  const file = withBytes(language, pointer =>
    create((error, size) => api.tinyasr_file_new(models, pointer, 4, error, size)));
  const words = [];
  function drain() {
    for (let result; (result = api.tinyasr_file_next(file));) {
      words.push(...JSON.parse(read(result)));
    }
  }
  try {
    for (let offset = 0; offset < pcm.length; offset += 80000) {
      const chunk = pcm.subarray(offset, offset + 80000);
      withBytes(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
        pointer => api.tinyasr_file_push(file, pointer, chunk.length));
      drain();
    }
    api.tinyasr_file_finish(file);
    drain();
    return words.map((word, index) => (index && !word.join ? " " : "") + word.text).join("").trim();
  } finally {
    api.tinyasr_file_free(file);
  }
}

self.onmessage = async ({ data }) => {
  try {
    engine ??= await loadEngine();
    self.postMessage({ transcript: transcribe(engine, data) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
