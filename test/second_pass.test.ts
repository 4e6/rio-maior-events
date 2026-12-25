// The second pass of collect.ts: once every host is done, the sources that failed on a passing error are tried once
// more. Nothing here reaches the network: fetch, sleep and the clock are fakes.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter, Source } from "../src/adapters/types.ts";
import { collectAll, main, SECOND_PASS_LATEST_S, SECOND_PASS_MAX_S, SECOND_PASS_WAIT_S } from "../src/collect.ts";
import type { CollectDeps, ProxyFetchers, SecondPass } from "../src/collect.ts";
import { HttpError, NetworkError, ProxyError, RedirectRefused, TimeoutError } from "../src/net-errors.ts";
import { ProxyGateway } from "../src/net.ts";
import type { Fetcher } from "../src/net.ts";
import { ROOT, WINDOW } from "./helpers.ts";

const page = { status: 200, body: new TextEncoder().encode(`<p>${"evento ".repeat(60)}</p>`), contentType: null };
const adapter: Adapter = {
  parse: (source, pages) => ({ items: [], past: [], text: new TextDecoder().decode(pages[0]!.body), truncated: false, note: null,
    follow: source.follow ? [{ url: source.url + "/event", data: null }] : [] }),
  details: (_source, pages) => pages.map((p) => ({ url: p.url, title: "t", start: null, end: null, venue: null, excerpt: null })),
};
const source = (name: string, host = name, extra: Partial<Source> = {}): Source => ({
  name, label: name, adapter: "fake", town: "x", group: "g", url: `https://${host}.example/${name}`, ...extra });

const http = (code: number) => new HttpError(code, "x");
const reset = () => new NetworkError("reset", "ECONNRESET");

/** A world with a clock: `direct` and `proxied` say what a request throws, given how often its URL was asked for that way; `took` is
 *  the seconds that request takes. */
function world(direct: (url: string, n: number) => unknown, proxied?: (url: string, n: number) => unknown,
  took: (n: number) => number = () => 0) {
  const w = { now: 0, log: [] as string[], sleeps: [] as number[], lines: [] as string[], passes: [] as SecondPass[] };
  const counts = new Map<string, number>();
  const make = (via: string, fail: (url: string, n: number) => unknown): Fetcher => async (url) => {
    const key = `${via} ${url.replace(/^https:\/\/|\.example/g, "")}`;
    w.log.push(key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    w.now += took(counts.get(key)!);
    const error = fail(url, counts.get(key)!);
    if (error) throw error;
    return page;
  };
  const proxy: ProxyFetchers | null = proxied ? { fetch: make("proxy", proxied), followFetch: make("proxy", proxied) } : null;
  const deps: CollectDeps = {
    fetch: make("direct", direct), proxy, adapters: { fake: adapter }, random: () => 0, maxWorkers: 1,
    clock: () => w.now, sleep: async (s) => { w.sleeps.push(s); w.now += s; },
    report: (l) => w.lines.push(l), onSecondPass: (p) => w.passes.push(p),
  };
  return { w, deps, run: (list: Source[], more: CollectDeps = {}) => collectAll(list, WINDOW, {}, 0, { ...deps, ...more }) };
}

describe("which failures get a second pass", () => {
  const yes: [string, () => unknown][] = [["timeout", () => new TimeoutError("t")], ["reset", reset],
    ["closed", () => new NetworkError("x", "ConnectionClosed")], ["500", () => http(500)], ["503", () => http(503)],
    ["gateway 502", () => new ProxyError("proxy failed: 502", false, 502)], ["dns try again", () => new NetworkError("x", "EAI_AGAIN")],
    ["dns try again, in the message only", () => new NetworkError("<urlopen error getaddrinfo EAI_AGAIN www.x.pt>")]];
  const no: [string, () => unknown][] = [["403", () => http(403)], ["429", () => http(429)], ["404", () => http(404)],
    ["tls", () => new NetworkError("unable to verify the first certificate", "UNABLE_TO_VERIFY_LEAF_SIGNATURE")],
    ["unknown host", () => new NetworkError("x", "ENOTFOUND")], ["redirect", () => new RedirectRefused("x")], ["other", () => new Error("x")],
    ["gateway 407", () => new ProxyError("proxy failed: 407", true, 407)], ["budget", () => new ProxyError("proxy budget reached")],
    ["gateway without a status", () => new ProxyError("proxy failed: tunnel")]];

  for (const [name, error] of yes) test(`${name}: waits, then reads it`, async () => {
    const { w, run } = world((_url, n) => (n === 1 ? error() : null));
    const [result] = await run([source("a")]);
    expect(result).toMatchObject({ ok: true, error: null });
    expect(result).not.toHaveProperty("refused");
    expect(w.log).toEqual(["direct a/a", "direct a/a"]);
    expect(w.sleeps).toEqual([SECOND_PASS_WAIT_S]);
    expect(w.passes).toEqual([{ tried: ["a"], read: ["a"] }]);
  });
  for (const [name, error] of no) test(`${name}: neither waits nor asks again`, async () => {
    const { w, run } = world(error);
    expect((await run([source("a")]))[0]!.ok).toBe(false);
    expect(w.log).toEqual(["direct a/a"]);
    expect(w.sleeps).toEqual([]);
    expect(w.passes).toEqual([]);
  });

  test("an adapter that cannot read its page, or a request with a body, is not asked again", async () => {
    const bad = world(() => null);
    await bad.run([source("a")], { adapters: { fake: { parse: () => { throw new Error("layout"); } } } });
    expect(bad.w.log).toHaveLength(1);
    const post = world(reset);
    await post.run([source("a")], { adapters: { fake: { ...adapter, requests: (s) => [{ url: s.url, data: new Uint8Array([1]) }] } } });
    expect(post.w.log).toHaveLength(1);
    expect(post.w.sleeps).toEqual([]);
  });

  test("a real gateway's 5xx carries its status, a 407 is dead", () => {
    const gw = new ProxyGateway("http://u:p@gw.example:823");
    expect(gw.failure({ code: "ERR_PROXY_TUNNEL", status: 502 })).toMatchObject({ status: 502, dead: false });
    expect(gw.failure({ code: "ERR_PROXY_TUNNEL", status: 407 })).toMatchObject({ status: 407, dead: true });
  });
});

describe("what the second pass does", () => {
  test("a host's failed and skipped sources run again, the ones read are not; follows are read and the order kept", async () => {
    for (const error of [reset(), new ProxyError("proxy failed: 502", false, 502)]) { // skipped as refused, and as a proxy failure
      const { w, run } = world((url, n) => (url.endsWith("/b") && n === 1 ? error : null));
      const results = await run([source("a", "h"), source("b", "h", { follow: 1 }), source("c", "h"), source("d")]);
      expect(results.map((r) => [r.name, r.ok])).toEqual([["a", true], ["b", true], ["c", true], ["d", true]]);
      expect(results[1]!.details).toHaveLength(1);
      expect(w.log.slice(w.log.indexOf("direct d/d") + 1).filter((l) => l.startsWith("direct h/"))).toEqual(["direct h/b", "direct h/c", "direct h/b/event"]);
      expect(w.log.filter((l) => l === "direct h/a")).toHaveLength(1);
      expect(w.log.filter((l) => l === "direct d/d")).toHaveLength(1);
      expect(w.passes).toEqual([{ tried: ["b", "c"], read: ["b", "c"] }]);
    }
  });

  test("sources skipped after a 403 are left alone", async () => {
    const { w, run } = world(() => http(403));
    await run([source("a", "h"), source("b", "h")]);
    expect(w.log).toEqual(["direct h/a"]);
  });

  test("a host that went over to the proxy starts there, with fresh retries and no second direct request", async () => {
    // three resets use up the first pass; two more and then a page
    const { w, run } = world(() => http(403), (_url, n) => (n <= 5 ? reset() : null));
    const [result] = await run([source("a")]);
    expect(result).toMatchObject({ ok: true, via: "proxy" });
    expect(w.log).toEqual(["direct a/a", ...Array(6).fill("proxy a/a")]);
    expect(w.sleeps).toEqual([2, 5, SECOND_PASS_WAIT_S, 2, 5]);
  });

  test("a host that went over to a proxy now dead or out of budget keeps its first error and nobody waits", async () => {
    const { w, deps, run } = world(() => http(403), () => reset());
    let usable = true;
    const proxy: ProxyFetchers = { ...deps.proxy!, available: () => usable,
      fetch: async (url, data, signal) => { usable = false; return deps.proxy!.fetch(url, data, signal); } };
    const [result] = await run([source("a")], { proxy });
    expect(result!.error).toBe("URLError: reset");
    expect(w.log).toEqual(["direct a/a", "proxy a/a"]);
    expect(w.sleeps).toEqual([]);
  });

  test("a second failure stands, with the newer error, after one extra pass", async () => {
    const { w, run } = world((_url, n) => (n === 1 ? reset() : http(503)));
    const [result] = await run([source("a")]);
    expect(result).toMatchObject({ ok: false, error: "HTTP 503 x", refused: true });
    expect(w.log).toHaveLength(2);
    expect(w.passes).toEqual([{ tried: ["a"], read: [] }]);
  });

  test("a crawl delay longer than the wait is kept", async () => {
    const { w, deps } = world((_url, n) => (n === 1 ? reset() : null));
    await collectAll([source("a")], WINDOW, { "a.example": { delay: 90 } }, 0, deps);
    expect(w.sleeps).toEqual([90]);
  });
});

describe("the bounds of the second pass", () => {
  test("latest start, wait and length leave the collect step a margin of three minutes", () => {
    const workflow = readFileSync(join(ROOT, ".github", "workflows", "build.yml"), "utf8");
    const minutes = Number(/name: Collect the sources\n\s+timeout-minutes: (\d+)/.exec(workflow)![1]);
    expect(SECOND_PASS_LATEST_S + SECOND_PASS_WAIT_S + SECOND_PASS_MAX_S).toBeLessThanOrEqual((minutes - 3) * 60);
  });

  test("a first pass that took too long gets no second one, and its results stand", async () => {
    const { w, run } = world((url) => (url.includes("//b.") ? reset() : null), undefined, () => SECOND_PASS_LATEST_S / 2 + 1);
    const results = await run([source("a"), source("b")]);
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    expect(w.log).toHaveLength(2);
    expect(w.sleeps).toEqual([]);
    expect(w.lines.at(-1)).toContain("second pass skipped");
  });

  test("the deadline ends the pass: what it read counts, the rest keep their first error", async () => {
    const { w, run } = world((_url, n) => (n === 1 ? reset() : null), undefined, (n) => (n === 1 ? 0 : SECOND_PASS_MAX_S / 2));
    const results = await run([source("a"), source("b"), source("c")]);
    expect(results.map((r) => [r.ok, r.error])).toEqual([[true, null], [true, null], [false, "URLError: reset"]]);
    expect(w.passes).toEqual([{ tried: ["a", "b", "c"], read: ["a", "b"] }]);
  });

  test("a deadline between event pages keeps the list result and the event pages read", async () => {
    const two: Adapter = { ...adapter, parse: (s, p, win) => ({ ...adapter.parse(s, p, win),
      follow: [1, 2, 3].map((i) => ({ url: `${s.url}/${i}`, data: null })) }) };
    const { w, run } = world((url, n) => (url.endsWith("/a") && n === 1 ? reset() : null), undefined, () => SECOND_PASS_MAX_S / 2);
    const [result] = await run([source("a", "a", { follow: 3 })], { adapters: { fake: two } });
    expect(result!.ok).toBe(true);
    expect(result!.details).toHaveLength(1); // the list page and one event page fit
    expect(w.log).toEqual(["direct a/a", "direct a/a", "direct a/a/1"]);
  });
});

describe("the second pass in main", () => {
  const config = { default_delay: 0, groups: { g: "G" }, sources: [source("a"), source("b")] };
  const runMain = async (deps: CollectDeps) => {
    const dir = join(mkdtempSync(join(tmpdir(), "second-")), "collected");
    const code = await main([dir], { ...deps, config, env: {}, out: () => {}, err: () => {}, today: "2026-10-20" });
    return { code, dir, read: (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8")) };
  };

  test("index.json names the sources tried again; the group file and a clean run say nothing of it", async () => {
    const { deps } = world((url, n) => (url.includes("//b.") && n === 1 ? reset() : null));
    const r = await runMain(deps);
    expect(r.code).toBe(0);
    expect(r.read("index.json").second_pass).toEqual({ tried: ["b"], read: ["b"] });
    expect(r.read("index.json").sources[1]).not.toHaveProperty("transient");
    expect(r.read("g.json").sources[1]).not.toHaveProperty("transient");
    expect((await runMain(world(() => null).deps)).read("index.json")).not.toHaveProperty("second_pass");
  });

  test("an interrupt during the wait makes no more requests, writes nothing and exits 130", async () => {
    const stop = new AbortController();
    const { w, deps } = world((url) => (url.includes("//b.") ? reset() : null));
    const r = await runMain({ ...deps, signal: stop.signal, sleep: async () => { stop.abort(); } });
    expect(r.code).toBe(130);
    expect(existsSync(r.dir)).toBe(false);
    expect(w.log).toHaveLength(2);
  });
});
