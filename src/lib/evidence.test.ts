import { describe, expect, it } from "vitest";
import { EvidenceStore } from "@/lib/evidence";

describe("EvidenceStore", () => {
  it("ids are sequential E1, E2", () => {
    const s = new EvidenceStore();
    expect(s.add("cg", "a", {})).toBe("E1");
    expect(s.add("cg", "b", {})).toBe("E2");
    expect(s.list().map((e) => e.id)).toEqual(["E1", "E2"]);
    expect(s.toJSON()).toHaveLength(2);
    expect(s.get("E2")?.label).toBe("b");
  });

  it('resolveNumber reads nested path and coerces "123.5"', () => {
    const s = new EvidenceStore();
    const id = s.add("cg", "pool", {
      attributes: { reserve_in_usd: "123.5", n: 7 },
      data: [{ attributes: { reserve_in_usd: "9" } }],
    });
    expect(s.resolveNumber(id, "attributes.reserve_in_usd")).toBe(123.5);
    expect(s.resolveNumber(id, "attributes.n")).toBe(7);
    expect(s.resolveNumber(id, "data.0.attributes.reserve_in_usd")).toBe(9);
    expect(s.add("cg", "raw", "42")).toBe("E2");
    expect(s.resolveNumber("E2")).toBe(42);
  });

  it("resolveNumber returns undefined for non-numeric and missing", () => {
    const s = new EvidenceStore();
    const id = s.add("cg", "x", { a: "abc", b: null, c: "", d: Infinity, e: "NaN", f: {}, g: true });
    for (const p of ["a", "b", "c", "d", "e", "f", "g", "zzz", "a.b"]) {
      expect(s.resolveNumber(id, p)).toBeUndefined();
    }
    expect(s.resolveNumber("E99", "a")).toBeUndefined();
  });

  it('get returns undefined for unknown id "E999" and malformed "X1"', () => {
    const s = new EvidenceStore();
    s.add("cg", "x", 1);
    expect(s.get("E999")).toBeUndefined();
    for (const bad of ["X1", "E", "E01", "E0", "e1", "E1 "]) {
      expect(s.get(bad)).toBeUndefined();
    }
  });

  it("coerces only plain decimal strings", () => {
    const s = new EvidenceStore();
    const id = s.add("cg", "x", {
      h: "0x10", w: " 5 ", i: "Infinity", p: "+5", d: ".5", e: "1e3", t: "1.2e-7", n: "-26.5",
    });
    for (const k of ["h", "w", "i", "p", "d"]) expect(s.resolveNumber(id, k)).toBeUndefined();
    expect(s.resolveNumber(id, "e")).toBe(1000);
    expect(s.resolveNumber(id, "t")).toBe(1.2e-7);
    expect(s.resolveNumber(id, "n")).toBe(-26.5);
  });

  it("does not leak array length or prototype members", () => {
    const s = new EvidenceStore();
    const id = s.add("cg", "x", { data: [1, 2], o: { a: 1 } });
    for (const p of ["data.length", "data.constructor", "data.__proto__", "data.toString", "o.constructor", "o.__proto__", "o.toString", "constructor", "__proto__", "toString"]) {
      expect(s.resolveNumber(id, p)).toBeUndefined();
    }
    expect(s.resolveNumber(id, "data.1")).toBe(2);
  });
});
