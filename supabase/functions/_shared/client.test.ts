import { assertEquals } from "jsr:@std/assert@^1";
import { parseClient } from "./client.ts";

Deno.test("parseClient reads the desktop's User-Agent", () => {
  assertEquals(parseClient("Herzies/0.9.3 (macos 15.2.0; aarch64)"), {
    version: "0.9.3",
    os: "macos",
    osVersion: "15.2.0",
    arch: "aarch64",
  });
  assertEquals(parseClient("Herzies/1.0.0-beta.2 (windows 10.0.22631; x86_64)"), {
    version: "1.0.0-beta.2",
    os: "windows",
    osVersion: "10.0.22631",
    arch: "x86_64",
  });
  // The OS version couldn't be read.
  assertEquals(parseClient("Herzies/0.9.3 (linux; x86_64)"), {
    version: "0.9.3",
    os: "linux",
    osVersion: null,
    arch: "x86_64",
  });
});

Deno.test("parseClient ignores anything else", () => {
  assertEquals(parseClient(null), null);
  assertEquals(parseClient(""), null);
  // The enrichment client's agent, and browsers.
  assertEquals(parseClient("Herzies/0.9.3 ( https://www.herzies.app )"), null);
  assertEquals(parseClient("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), null);
  assertEquals(parseClient(`Herzies/0.9.3 (${"x".repeat(17)}; aarch64)`), null);
  assertEquals(parseClient("Herzies/0.9.3 (macos; aarch64) extra"), null);
  assertEquals(parseClient("Herzies/0.9.3 (macos 15 2; aarch64)"), null);
});
