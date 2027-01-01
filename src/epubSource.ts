// Foliate's ZIP reader uses random access via slice(...).arrayBuffer().
// Keep the first page independent of unrelated chapters and large illustrations.
const block = 128 * 1024;
export const recentLimit = 64 * 1024 * 1024;

export async function openEpub(url: string, signal: AbortSignal) {
  const first = await fetch(url, {
    headers: { Range: `bytes=0-${block - 1}` },
    signal,
    priority: "high",
  });
  if (first.status === 200) return first.blob();
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(
    first.headers.get("content-range") || "",
  );
  const size = Number(range?.[2]);
  if (
    first.status !== 206 ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > recentLimit ||
    Number(range?.[1]) + 1 !== Math.min(size, block)
  ) {
    await first.body?.cancel();
    return;
  }
  const head = await first.blob();
  if (head.size !== Math.min(size, block)) return;
  if (head.size === size) return head;
  return new EpubSource(url, signal, size, head);
}

export class EpubSource {
  readonly name = "book.epub";
  readonly type = "application/epub+zip";
  private blocks = new Map<number, Promise<Blob>>();

  constructor(
    private url: string,
    private signal: AbortSignal,
    readonly size: number,
    head: Blob,
  ) {
    this.blocks.set(0, Promise.resolve(head));
  }

  private async load(start: number, end: number, background: boolean) {
    const r = await fetch(this.url, {
      headers: { Range: `bytes=${start}-${end - 1}` },
      signal: this.signal,
      priority: background ? "low" : "high",
    });
    if (
      r.status !== 206 ||
      r.headers.get("content-range") !==
        `bytes ${start}-${end - 1}/${this.size}`
    ) {
      await r.body?.cancel();
      throw Error("Unexpected EPUB range");
    }
    const part = await r.blob();
    if (part.size !== end - start) throw Error("Incomplete EPUB range");
    return part;
  }

  private async read(start: number, end: number, background = false) {
    const parts: Promise<Blob>[] = [];
    for (
      let offset = Math.floor(start / block) * block;
      offset < end;
      offset += block
    ) {
      if (!this.blocks.has(offset)) {
        let next = Math.min(offset + block, this.size);
        while (
          next < end &&
          !this.blocks.has(next) &&
          next - offset < 4 * block
        )
          next = Math.min(next + block, this.size);
        const request = this.load(offset, next, background);
        for (let i = offset; i < next; i += block) {
          const from = i - offset;
          this.blocks.set(
            i,
            request.then(
              (blob) => blob.slice(from, from + block),
              (err) => {
                this.blocks.delete(i);
                throw err;
              },
            ),
          );
        }
      }
      parts.push(this.blocks.get(offset)!);
    }
    return new Blob(await Promise.all(parts), { type: this.type }).slice(
      start % block,
      (start % block) + end - start,
      this.type,
    );
  }

  slice(start = 0, end = this.size) {
    return {
      arrayBuffer: async () =>
        (await this.read(start, Math.min(this.size, end))).arrayBuffer(),
    };
  }
  async arrayBuffer() {
    return (await this.read(0, this.size)).arrayBuffer();
  }
  async complete() {
    // At most one background request at a time. Foreground reads can jump ahead.
    for (let i = block; i < this.size; i += 4 * block) {
      this.signal.throwIfAborted();
      await this.read(i, Math.min(this.size, i + 4 * block), true);
    }
    return this.read(0, this.size);
  }
}
