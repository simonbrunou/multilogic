interface GameExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  reserve(length: number): number;
  execute(): number;
  result(): number;
}

export function bind(instance: WebAssembly.Instance) {
  const wasm = instance.exports as GameExports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return function call<T>(op: string, args: unknown): T {
    const bytes = encoder.encode(JSON.stringify({ op, args }));
    const address = wasm.reserve(bytes.length);
    // Either Wasm call can grow memory and detach an earlier view.
    new Uint8Array(wasm.memory.buffer, address, bytes.length).set(bytes);
    const length = wasm.execute();
    const response = decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.result(), Math.abs(length)));
    if (length < 0) throw new Error(response);
    return JSON.parse(response);
  };
}
