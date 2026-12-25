// Port of tests/python/test_adapter_riomaior_calendar.py.
import { describe, expect, test } from "bun:test";
import { WINDOW, fixture } from "./helpers.ts";
import { CM_NOTE, parseItems, riomaior_calendar } from "../src/adapters/riomaior_calendar.ts";
import { lisbonTime } from "../src/adapters/common.ts";
import type { Source, Window } from "../src/adapters/types.ts";

const BASE = "https://www.cm-riomaior.pt";
const SOURCE: Source = { name: "cm", label: "cm", group: "g", url: BASE + "/index.php?option=com_ajax&moduleId=223", town: "Rio Maior",
  adapter: "riomaior_calendar" };
const enc = (s: string) => new TextEncoder().encode(s);

const items = (raw: Uint8Array, window: Window = WINDOW) => parseItems(raw, window, BASE);

describe("CmJson", () => {
  test("test_keeps_only_the_window_and_unescapes", () => {
    const got = items(fixture("cm.json"));
    expect(got.map((i) => i.title)).toEqual(["Earlier", 'Concerto "Natal" & Coro']);
    expect(got[1]!.date).toBe("2026-10-24");
    expect(got[1]!.start).toBe("2026-10-24T21:00:00");
    expect(got[1]!.description).toBe("Entrada livre '");
  });

  test("a start without an offset is UTC, in summer time and in winter time", () => {
    expect(items(fixture("cm.json"))[1]!.local_start).toBe("2026-10-24T22:00+01:00");
    const raw = enc('{"data":[{"title":"Winter","start":"2026-10-29T21:30:00","url":"","extendedProps":{"description":""}}]}');
    expect(items(raw)[0]!.local_start).toBe("2026-10-29T21:30+00:00");
  });

  test("test_lisbon_time_switches_on_the_last_sundays", () => {
    const cases: [number[], string][] = [
      [[2026, 10, 24, 20, 30], "2026-10-24T21:30+01:00"],
      [[2026, 10, 25, 0, 59], "2026-10-25T01:59+01:00"],
      [[2026, 10, 25, 1, 0], "2026-10-25T01:00+00:00"],
      [[2026, 10, 29, 21, 30], "2026-10-29T21:30+00:00"],
      [[2026, 3, 29, 0, 59], "2026-03-29T00:59+00:00"],
      [[2026, 3, 29, 1, 0], "2026-03-29T02:00+01:00"],
      [[2026, 12, 31, 23, 30], "2026-12-31T23:30+00:00"],
    ];
    for (const [p, expected] of cases) {
      expect(lisbonTime(Date.UTC(p[0]!, p[1]! - 1, p[2]!, p[3]!, p[4]!)).isoMinutes).toBe(expected);
    }
  });

  test("test_date_is_the_local_day", () => {
    const raw = enc('{"data":[{"title":"Late","start":"2026-07-10T23:30:00","url":"","extendedProps":{"description":""}}]}');
    expect(items(raw, ["2026-07-11", "2026-07-11"])[0]!.date).toBe("2026-07-11");
  });

  test("urls become absolute and ASCII", () => {
    expect(items(fixture("cm.json"))[1]!.url).toBe("https://www.cm-riomaior.pt/rotas-menu/informa%C3%A7%C3%B5es/eventos/concerto");
  });

  test("test_window_is_inclusive", () => {
    expect(items(fixture("cm.json"), ["2026-10-24", "2026-10-24"]).length).toBe(1);
  });

  test("anything but a data array is an error, the module's own error body and the old bare array included", () => {
    for (const body of ['{"a": 1}', '{"error":true,"code":404,"message":"x"}', '{"success":true,"data":null}', "[]"]) {
      expect(() => items(enc(body)), body).toThrow("expected an object with a data array");
    }
  });
});

describe("Adapter", () => {
  test("one GET with the window, a day wider on each side", () => {
    const [request, ...rest] = riomaior_calendar.requests!(SOURCE, ["2026-10-20", "2027-04-20"]);
    expect(rest).toEqual([]);
    expect(request!.data).toBeNull();
    expect([...new URL(request!.url).searchParams]).toEqual([["option", "com_ajax"], ["moduleId", "223"],
      ["start", "2026-10-19T00:00:00.000Z"], ["end", "2027-04-22T00:00:00.000Z"]]);
  });

  test("test_parse_carries_the_note_and_no_text", () => {
    const parsed = riomaior_calendar.parse(SOURCE, [{ url: SOURCE.url, status: 200, body: fixture("cm.json"), contentType: null }], WINDOW);
    expect(parsed.items.length).toBe(2);
    expect(parsed.note).toBe(CM_NOTE);
    expect(parsed.text).toBeNull();
  });

  test("test_zero_items_is_ok_with_a_note", () => {
    const parsed = riomaior_calendar.parse(SOURCE, [{ url: SOURCE.url, status: 200, body: enc('{"success":true,"data":[]}'), contentType: null }], WINDOW);
    expect(parsed.items).toEqual([]);
    expect(parsed.note!.startsWith("0 items in window")).toBe(true);
  });
});
