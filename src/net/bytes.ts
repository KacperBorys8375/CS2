/** Zapis i odczyt binarny wiadomości sieciowych. Odczyt poza końcem rzuca wyjątek — wołający odrzuca wtedy całą wiadomość. */
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Writer {
  private buf = new Uint8Array(2048);
  private view = new DataView(this.buf.buffer);
  length = 0;

  reset(): this {
    this.length = 0;
    return this;
  }

  private room(n: number): number {
    const at = this.length;
    if (at + n > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, at + n));
      next.set(this.buf);
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    this.length = at + n;
    return at;
  }

  // Najpierw miejsce, potem `view`: powiększenie bufora podmienia widok.
  u8(v: number): void { const at = this.room(1); this.view.setUint8(at, v); }
  i8(v: number): void { const at = this.room(1); this.view.setInt8(at, v); }
  u16(v: number): void { const at = this.room(2); this.view.setUint16(at, v, true); }
  i16(v: number): void { const at = this.room(2); this.view.setInt16(at, v, true); }
  u32(v: number): void { const at = this.room(4); this.view.setUint32(at, v, true); }
  f32(v: number): void { const at = this.room(4); this.view.setFloat32(at, v, true); }
  f64(v: number): void { const at = this.room(8); this.view.setFloat64(at, v, true); }
  str(s: string): void {
    const b = enc.encode(s).subarray(0, 255);
    this.u8(b.length);
    this.raw(b);
  }
  raw(b: Uint8Array): void {
    const at = this.room(b.length);
    this.buf.set(b, at);
  }
  /** Podgląd bez kopiowania — ważny do następnego zapisu. */
  peek(from = 0): Uint8Array {
    return this.buf.subarray(from, this.length);
  }
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.length);
  }
}

export class Reader {
  private readonly view: DataView;
  at = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get left(): number {
    return this.bytes.length - this.at;
  }

  private skip(n: number): number {
    const at = this.at;
    this.at += n;
    return at;
  }

  u8(): number { return this.view.getUint8(this.skip(1)); }
  i8(): number { return this.view.getInt8(this.skip(1)); }
  u16(): number { return this.view.getUint16(this.skip(2), true); }
  i16(): number { return this.view.getInt16(this.skip(2), true); }
  u32(): number { return this.view.getUint32(this.skip(4), true); }
  f32(): number { return this.view.getFloat32(this.skip(4), true); }
  f64(): number { return this.view.getFloat64(this.skip(8), true); }
  str(): string {
    return dec.decode(this.raw(this.u8()));
  }
  raw(n: number): Uint8Array {
    if (n > this.left) throw new RangeError('Wiadomość ucięta');
    const at = this.skip(n);
    return this.bytes.subarray(at, at + n);
  }
}
