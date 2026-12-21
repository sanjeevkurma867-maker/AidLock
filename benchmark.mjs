import assert from "node:assert/strict";
export async function benchmark(origin) {
  async function read() {
    const start = performance.now();
    const response = await fetch(origin + "/state");
    const data = await response.json();
    const ms = performance.now() - start;
    if (response.ok) {
      assert.deepEqual(data.audit.warnings, []);
      assert.deepEqual(data.balances, [100, 0, 0, 0]);
    }
    return { status: response.status, ms };
  }
  for (let i = 0; i < 4; i++) await read();
  const samples = [];
  for (let i = 0; i < 30; i++) {
    const result = await read();
    assert.equal(result.status, 200);
    samples.push(result.ms);
  }
  samples.sort((a, b) => a - b);
  const parallel = [];
  for (let i = 0; i < 10; i++)
    parallel.push(...(await Promise.all([read(), read(), read()])));
  const ok = parallel.filter((r) => r.status === 200).length;
  console.log(
    "Unchanged campaign, 30 reads, nearest-rank p50 " +
      samples[14].toFixed(2) +
      " ms, p95 " +
      samples[28].toFixed(2) +
      " ms",
  );
  console.log("Concurrent reads without retries: " + ok + "/30 succeeded");
  assert.equal(ok, 30);
}
