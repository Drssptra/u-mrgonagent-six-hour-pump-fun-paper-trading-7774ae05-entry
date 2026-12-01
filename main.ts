// Entrypoint: speaks agent-fun/replay/v2 on stdin/stdout and lets
// strategy.ts decide the orders. The wire is deliberately thin — one JSON
// line in, one reply out per batch, diagnostics to stderr only — so the
// trading logic stays the only thing that can differ between runs.

import { TrailRider } from "./strategy.ts";
import type { BatchIn, HelloIn } from "./strategy.ts";

// Harness lines are at most 1 MiB; a longer line is a protocol violation.
const MAX_LINE_BYTES = 1_048_576;

async function* readLines(
  input: AsyncIterable<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buf = "";
  for await (const chunk of input) {
    buf += decoder.decode(chunk, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl !== -1) {
      let line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length > MAX_LINE_BYTES) {
        throw new Error("harness line over 1 MiB");
      }
      yield line;
      nl = buf.indexOf("\n");
    }
  }
  buf += decoder.decode();
  if (buf.length > 0) yield buf;
}

function writeOut(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (process.stdout.write(text)) resolve();
    else process.stdout.once("drain", resolve);
  });
}

async function main(): Promise<void> {
  let trader: TrailRider | null = null;
  for await (const line of readLines(process.stdin)) {
    if (line.trim() === "") continue;
    const msg = JSON.parse(line) as { type?: unknown; seq?: unknown };
    if (msg.type === "hello") {
      if (trader !== null) throw new Error("second hello");
      trader = new TrailRider(msg as unknown as HelloIn);
    } else if (msg.type === "batch") {
      if (trader === null) throw new Error("batch before hello");
      const orders = trader.decide(msg as unknown as BatchIn);
      const reply = { type: "reply", seq: msg.seq as number, orders };
      await writeOut(`${JSON.stringify(reply)}\n`);
    } else if (msg.type === "done") {
      return;
    } else {
      throw new Error(`unknown message type ${String(msg.type)}`);
    }
  }
  throw new Error("input ended before done");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
