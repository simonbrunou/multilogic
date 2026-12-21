interface GameExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  reserve(length: number): number;
  execute(): number;
  result(): number;
}

/** An empty Wasm module compiles too. Check the exports the game calls. */
export function checkGame(module: WebAssembly.Module) {
  const exports = WebAssembly.Module.exports(module);
  for (const name of ['memory', 'reserve', 'execute', 'result']) {
    const kind = name === 'memory' ? 'memory' : 'function';
    if (!exports.some(item => item.name === name && item.kind === kind)) {
      throw new Error('Missing game export: ' + name);
    }
  }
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
