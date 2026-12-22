import { test } from "node:test";
import assert from "node:assert/strict";
import { dumpFingerprint } from "../scripts/lib/dump-fingerprint.mjs";
const dump = rows => `-- ignored header\nCOPY media_core.sample (id, value) FROM stdin;\n${rows}\n\\.\n`;
test("dump comparison ignores row order but retains exact escaped values and column definitions", () => {
  const first = dumpFingerprint(dump("a\tline\\nvalue\nb\t\\N"));
  assert.deepEqual(first, dumpFingerprint(dump("b\t\\N\na\tline\\nvalue").replaceAll("\n", "\r\n")));
  assert.notEqual(first.digest, dumpFingerprint(dump("a\tchanged\nb\t\\N")).digest);
  assert.notEqual(first.digest, dumpFingerprint(dump("a\tline\\nvalue\nb\t\\N").replace("(id, value)", "(value, id)")).digest);
});
test("malformed/duplicate COPY sections are rejected", () => {
  assert.throws(() => dumpFingerprint(dump("a\tx") + dump("b\ty")), /duplicate/);
  assert.throws(() => dumpFingerprint("COPY media_core.sample (id) FROM stdin;\na"), /unterminated/);
  assert.throws(() => dumpFingerprint("-- no data"), /no supported/);
});
