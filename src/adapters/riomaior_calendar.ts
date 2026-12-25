// Port of scripts/adapters/riomaior_calendar.py. Owned by T7.
import type { Adapter, Request, RioMaiorItem, Window } from "./types.ts";
import { lisbonTime } from "./common.ts";
import { isObject, loadJsonBody, truthy } from "./json-body.ts";
import { parseIsoDatetime } from "../py/datetime.ts";
import { unescape } from "../py/html_unescape.ts";
import { pyStrip } from "../py/str.ts";
import { cleanUrl, urlencode, urlsplit } from "../url.ts";

/** riomaior_calendar.CM_NOTE */
export const CM_NOTE =
  "start is UTC, sent without an offset; local_start and date are mainland Portugal time. " +
  "An all-day item can show 00:00 or 01:00 local: check it against the event page";

const DAY_MS = 86_400_000;
const shiftDay = (day: string, days: number) => new Date(Date.parse(day + "T00:00:00Z") + days * DAY_MS).toISOString();

/** The site's own widget (media/mod_calendar/js/calendar.js 3.2.0) sends a GET with the range; without one the
 *  endpoint picks a short range of its own. A day more on each side, because the window is in Lisbon days and the
 *  range in UTC: parseItems trims it. */
export function requestUrl(url: string, window: Window): string {
  return url + "&" + urlencode([["start", shiftDay(window[0], -1)], ["end", shiftDay(window[1], 2)]]);
}

/** `value or ""` of a field that must be a string when set. */
function text(value: unknown): string {
  if (!truthy(value)) return "";
  if (typeof value !== "string") throw new TypeError("expected a string");
  return value;
}

/** riomaior_calendar.parse_items: items inside the window, sorted by start. `start` comes without an offset and is
 *  UTC all the same (references/sources.md), which is how parseIsoDatetime reads it. */
export function parseItems(raw: Uint8Array, window: Window, base: string): RioMaiorItem[] {
  const body = loadJsonBody(raw);
  const data = isObject(body) ? body["data"] : null;
  if (!Array.isArray(data)) throw new Error("expected an object with a data array");
  const items: RioMaiorItem[] = [];
  for (const entry of data) {
    if (!isObject(entry)) throw new TypeError("expected an object");
    const start = text(entry["start"]);
    const moment = parseIsoDatetime(start);
    if (moment === null) continue;
    const local = lisbonTime(moment.ms);
    const date = local.date;
    if (!(window[0] <= date && date <= window[1])) continue;
    const props = entry["extendedProps"];
    items.push({
      title: pyStrip(unescape(text(entry["title"]))),
      start,
      local_start: local.isoMinutes,
      date,
      url: cleanUrl(base + "/", text(entry["url"])),
      description: pyStrip(unescape(text(isObject(props) ? props["description"] : null))),
    });
  }
  return items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

export const riomaior_calendar: Adapter = {
  requests(source, window): Request[] {
    return [{ url: requestUrl(source.url, window), data: null }];
  },
  parse(source, pages, window) {
    const parts = urlsplit(source.url);
    const items = parseItems(pages[0]!.body, window, `${parts.scheme}://${parts.netloc}`);
    const note = items.length ? CM_NOTE : "0 items in window; " + CM_NOTE;
    return { items, text: null, truncated: false, past: [], note };
  },
};
