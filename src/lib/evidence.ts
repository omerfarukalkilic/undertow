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

export class EvidenceStore {
  private items: Evidence[] = [];

  add(source: string, label: string, value: unknown): EvidenceId {
    const id: EvidenceId = `E${this.items.length + 1}`;
    this.items.push({ id, source, label, fetchedAt: new Date().toISOString(), value });
    return id;
  }

  get(id: string): Evidence | undefined {
    if (!ID_RE.test(id)) return undefined;
    return this.items[Number(id.slice(1)) - 1];
  }

  resolveNumber(id: string, path?: string): number | undefined {
    const ev = this.get(id);
    if (!ev) return undefined;
    let cur: unknown = ev.value;
    if (path) {
      for (const seg of path.split(".")) {
        if (cur === null || typeof cur !== "object") return undefined;
        if (Array.isArray(cur) ? !INDEX_RE.test(seg) : false) return undefined;
        if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
        cur = (cur as Record<string, unknown>)[seg];
      }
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
