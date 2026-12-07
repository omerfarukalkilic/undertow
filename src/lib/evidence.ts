export type EvidenceId = `E${number}`;

export interface Evidence {
  id: EvidenceId;
  source: string;
  label: string;
  fetchedAt: string;
  value: unknown;
}

const ID_RE = /^E[1-9]\d*$/;
const DECIMAL_RE = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const INDEX_RE = /^(0|[1-9]\d*)$/;

function toNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && DECIMAL_RE.test(v)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const hasOwn = (v: unknown, key: string): boolean =>
  v !== null && typeof v === "object" && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, key);

export class EvidenceStore {
  private items: Evidence[] = [];

  /** A store holding a stored report's evidence under the same ids (E1..En, in order); new entries continue from En+1. */
  static from(items: readonly Evidence[]): EvidenceStore {
    items.forEach((e, i) => {
      if (e.id !== `E${i + 1}`) throw new Error(`evidence out of order at ${i}: ${e.id}`);
    });
    const store = new EvidenceStore();
    store.items = items.map((e) => ({ ...e }));
    return store;
  }

  add(source: string, label: string, value: unknown): EvidenceId {
    const id: EvidenceId = `E${this.items.length + 1}`;
    this.items.push({ id, source, label, fetchedAt: new Date().toISOString(), value });
    return id;
  }

  get(id: string): Evidence | undefined {
    if (!ID_RE.test(id)) return undefined;
    return this.items[Number(id.slice(1)) - 1];
  }

  /**
   * Resolves id + dotted path to a finite number (own properties only). Two lenient shapes models really cite:
   * a leading "data" segment (tool results are shown as {"evidence","data":<stored value>}) is dropped unless the
   * stored value has its own `data` key; and no path on a derived `{ value, inputs }` object reads its `value`.
   */
  resolveNumber(id: string, path?: string): number | undefined {
    const ev = this.get(id);
    if (!ev) return undefined;
    let cur: unknown = ev.value;
    let segs = path ? path.split(".") : [];
    if (segs[0] === "data" && !hasOwn(cur, "data")) segs = segs.slice(1);
    if (segs.length === 0 && hasOwn(cur, "value")) {
      const v = (cur as Record<string, unknown>).value;
      if (typeof v === "number" && Number.isFinite(v)) cur = v;
    }
    for (const seg of segs) {
      if (cur === null || typeof cur !== "object") return undefined;
      if (Array.isArray(cur) ? !INDEX_RE.test(seg) : false) return undefined;
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
      cur = (cur as Record<string, unknown>)[seg];
    }
    return toNumber(cur);
  }

  list(): Evidence[] {
    return [...this.items];
  }

  toJSON(): Evidence[] {
    return this.list();
  }
}
