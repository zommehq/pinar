// Writes src/server/code-mode/quickjs-metered.wasm: the engine of
// `quickjs-wasi` with a fuel counter.
//
//   bun apps/server/scripts/meter-quickjs.ts
//
// The engine asks the host whether to go on only once in 10,000 of its steps,
// and one step can be a native operation over the whole heap. In the Workers
// build a script shares the thread with every other request, so that is not
// enough to stop it. Here each function and each loop of the module takes one
// unit from the exported global `fuel`, and each bulk copy takes its size; with
// none left the module traps, wherever it is.
//
// The new globals go after the existing ones, so no index changes.

import { fileURLToPath } from "node:url";

/** Bytes of a bulk copy or fill that cost one unit. */
const BYTES_PER_UNIT = 64;

const LOOP = 0x03;
const I32 = 0x7f;

function unsigned(value: number): number[] {
  const out: number[] = [];
  do {
    const byte = value & 0x7f;
    value >>>= 7;
    out.push(value === 0 ? byte : byte | 0x80);
  } while (value !== 0);
  return out;
}

class Reader {
  constructor(readonly bytes: Uint8Array, public at = 0) {}

  byte(): number {
    const value = this.bytes[this.at++];
    if (value === undefined) throw new Error("unexpected end of the module");
    return value;
  }

  /** LEB128; only its length matters for the signed ones. */
  leb(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.byte();
      value += (byte & 0x7f) * scale;
      scale *= 128;
      if ((byte & 0x80) === 0) return value;
    }
  }

  skip(count: number): void {
    this.at += count;
    if (this.at > this.bytes.length) throw new Error("unexpected end of the module");
  }
}

/** Reads one instruction and leaves the reader after it. */
function instruction(code: Reader): { opcode: number; sub: number } {
  const opcode = code.byte();
  let sub = -1;
  if (opcode === 0x02 || opcode === LOOP || opcode === 0x04) code.leb(); // block type
  else if (opcode === 0x0c || opcode === 0x0d) code.leb(); // br, br_if
  else if (opcode === 0x0e) for (let count = code.leb() + 1; count > 0; count -= 1) code.leb(); // br_table
  else if (opcode === 0x10) code.leb(); // call
  else if (opcode === 0x11) { code.leb(); code.leb(); } // call_indirect
  else if (opcode === 0x1c) for (let count = code.leb(); count > 0; count -= 1) code.byte(); // select with types
  else if (opcode >= 0x20 && opcode <= 0x26) code.leb(); // local, global, table
  else if (opcode >= 0x28 && opcode <= 0x3e) { // load, store
    if (code.leb() >= 64) throw new Error("a memory access with an index is not supported");
    code.leb();
  } else if (opcode === 0x3f || opcode === 0x40) code.leb(); // memory.size, memory.grow
  else if (opcode === 0x41 || opcode === 0x42) code.leb(); // i32.const, i64.const
  else if (opcode === 0x43) code.skip(4);
  else if (opcode === 0x44) code.skip(8);
  else if (opcode === 0xd0 || opcode === 0xd2) code.leb(); // ref.null, ref.func
  else if (opcode === 0xfc) {
    sub = code.leb();
    if (sub <= 7) { /* saturating conversions */ }
    else if (sub === 8 || sub === 10) { code.leb(); code.leb(); } // memory.init, memory.copy
    else if (sub === 9 || sub === 11) code.leb(); // data.drop, memory.fill
    else throw new Error(`instruction 0xfc ${sub} is not supported`);
  } else if (
    !(opcode <= 0x01 || opcode === 0x05 || opcode === 0x0b || opcode === 0x0f || opcode === 0x1a || opcode === 0x1b
      || (opcode >= 0x45 && opcode <= 0xc4) || opcode === 0xd1)
  ) throw new Error(`instruction 0x${opcode.toString(16)} is not supported`);
  return { opcode, sub };
}

export function meterModule(module: Uint8Array): Uint8Array<ArrayBuffer> {
  const reader = new Reader(module);
  if (new DataView(module.buffer, module.byteOffset).getUint32(0) !== 0x0061736d) throw new Error("not a WebAssembly module");
  reader.skip(8);
  const sections: Array<{ id: number; body: Uint8Array }> = [];
  while (reader.at < module.length) {
    const id = reader.byte();
    const size = reader.leb();
    sections.push({ id, body: module.subarray(reader.at, reader.at + size) });
    reader.skip(size);
  }
  const section = (id: number) => {
    const found = sections.find((item) => item.id === id);
    if (found === undefined) throw new Error(`the module has no section ${id}`);
    return found;
  };

  // Imported globals come first in the index space.
  const imports = new Reader(section(2).body);
  for (let count = imports.leb(); count > 0; count -= 1) {
    imports.skip(imports.leb());
    imports.skip(imports.leb());
    if (imports.byte() !== 0) throw new Error("the module imports something that is not a function");
    imports.leb();
  }

  const globals = section(6);
  const globalsReader = new Reader(globals.body);
  const fuel = globalsReader.leb();
  const size = fuel + 1;
  // A mutable i32 that starts with the largest value: the host sets the budget
  // of the run once the engine has started.
  const variable = [I32, 1, 0x41, 0xff, 0xff, 0xff, 0xff, 0x07, 0x0b];
  globals.body = Uint8Array.from([...unsigned(fuel + 2), ...globals.body.subarray(globalsReader.at), ...variable, ...variable]);

  const exported = section(7);
  const exportsReader = new Reader(exported.body);
  const exportCount = exportsReader.leb();
  const name = new TextEncoder().encode("fuel");
  exported.body = Uint8Array.from([
    ...unsigned(exportCount + 1), ...exported.body.subarray(exportsReader.at), name.length, ...name, 3, ...unsigned(fuel),
  ]);

  const get = (index: number) => [0x23, ...unsigned(index)];
  const set = (index: number) => [0x24, ...unsigned(index)];
  // fuel -= cost; if (fuel < 0) trap
  const spend = (cost: number[]) => [
    ...get(fuel), ...cost, 0x6b, ...set(fuel), ...get(fuel), 0x41, 0, 0x48, 0x04, 0x40, 0x00, 0x0b,
  ];
  const step = spend([0x41, 1]);
  // The size is on the top of the stack: keep it, take its cost, put it back.
  const bulk = [...set(size), ...spend([...get(size), 0x41, Math.log2(BYTES_PER_UNIT), 0x76]), ...get(size)];

  const codeSection = section(10);
  const code = new Reader(codeSection.body);
  const functions = code.leb();
  const bodies: Uint8Array[] = [Uint8Array.from(unsigned(functions))];
  for (let index = 0; index < functions; index += 1) {
    const length = code.leb();
    const body = new Reader(codeSection.body.subarray(code.at, code.at + length));
    code.skip(length);
    for (let count = body.leb(); count > 0; count -= 1) { body.leb(); body.byte(); } // locals
    const parts: Uint8Array[] = [body.bytes.subarray(0, body.at), Uint8Array.from(step)];
    let copied = body.at;
    while (body.at < length) {
      const start = body.at;
      const { opcode, sub } = instruction(body);
      if (opcode === LOOP) {
        parts.push(body.bytes.subarray(copied, body.at), Uint8Array.from(step));
        copied = body.at;
      } else if (sub === 8 || sub === 10 || sub === 11) {
        parts.push(body.bytes.subarray(copied, start), Uint8Array.from(bulk));
        copied = start;
      }
    }
    parts.push(body.bytes.subarray(copied));
    bodies.push(Uint8Array.from(unsigned(parts.reduce((sum, part) => sum + part.length, 0))), ...parts);
  }
  codeSection.body = new Uint8Array(Buffer.concat(bodies));

  const out: Uint8Array[] = [module.subarray(0, 8)];
  for (const { id, body } of sections) out.push(Uint8Array.from([id, ...unsigned(body.length)]), body);
  return new Uint8Array(Buffer.concat(out));
}

export const METERED_PATH = fileURLToPath(new URL("../src/server/code-mode/quickjs-metered.wasm", import.meta.url));

export async function meteredQuickJs(): Promise<Uint8Array<ArrayBuffer>> {
  return meterModule(await Bun.file(fileURLToPath(import.meta.resolve("quickjs-wasi/quickjs.wasm"))).bytes());
}

if (import.meta.main) {
  const metered = await meteredQuickJs();
  await WebAssembly.compile(metered);
  await Bun.write(METERED_PATH, metered);
  console.log(`${METERED_PATH}: ${metered.length} bytes`);
}
