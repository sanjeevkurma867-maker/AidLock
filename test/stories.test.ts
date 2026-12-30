// Plays all nine stories through the real relay and contract, then checks every rupee.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { rupees } from "../shared/protocol.ts";
import { stories, type Step } from "../web/src/story/stories.ts";
import { World, type Money } from "../web/src/story/world.ts";
import { setup } from "./setup.ts";

const start = { buyer: 500, contract: 0, seller: 50_000, warehouse: 50_000, courier: 50_000, funder: 20_000 };
const ends: Record<string, Partial<typeof start>> = {
  honest: { seller: 69_600, funder: 20_400 },
  "seller-brick": { buyer: 20_500 },
  "seller-alone": { buyer: 20_500, seller: 49_500 },
  "warehouse-fake": { buyer: 20_500, seller: 70_000, warehouse: 30_000 },
  "warehouse-return": { buyer: 20_500, seller: 70_000, warehouse: 30_000 },
  "courier-steals": { buyer: 20_500, seller: 70_000, courier: 30_000 },
  "courier-careless": { buyer: 20_500, seller: 70_000, courier: 30_000 },
  "buyer-brick": { seller: 69_600, funder: 20_400 },
  "buyer-denies": { seller: 70_000 },
};

/** A refusal only counts if it is for the reason the screen gives. */
const reasons: Record<string, RegExp> = {
  "Forge the next signature": /^The receiver did not sign this/,
  "Blame a friend with no money": /not on the route/,
  "Use a copied seal": /^The seal on the box did not sign this/,
  "Show an old receipt again": /not from the holder|older than the last receipt/,
  "Take the bond and run": /not enough free money/,
  "Take the buyer's money now": /not at that stage/,
};

let env: Awaited<ReturnType<typeof setup>>;
before(async () => { env = await setup(8611); });
after(() => env.stop());

describe("stories", () => {
  for (const story of stories) {
    test(`${story.who}: ${story.trick}`, { timeout: 30_000 }, async () => {
      const w = new World(env.net, env.chain, env.relay, story.pace);
      let last: Step | undefined;
      let sent = 0;
      for await (const step of story.play(w)) {
        last = step;
        assert.equal(w.txs.length > sent, step.onChain, `"${step.title}" says onChain=${step.onChain}`);
        sent = w.txs.length;
        assert.ok(step.end || step.next, "every step but the last leads somewhere");
        if (step.deadline) {
          const holder = step.baton as Exclude<Step["baton"], "panel" | null>;
          assert.equal(w.place((await w.chain.order(w.terms)).holder), holder, "the screen names the real holder");
          const tries = await w.escapes(holder);
          const answers = await Promise.all(tries.map((e) => w.chain.refusal(e.call, e.from)));
          assert.equal(tries.length, 5);
          tries.forEach((e, i) => assert.match(answers[i] ?? "accepted", reasons[e.label], `${story.id}: ${e.label}`));
        }
      }
      assert.ok(last?.end, "the story ends");
      const want = Object.fromEntries(
        Object.entries({ ...start, ...ends[story.id] }).map(([k, v]) => [k, rupees(v)]),
      ) as Money;
      assert.deepEqual(await w.money(), want);
      const history = await w.chain.history(w.id, w.openBlock);
      assert.equal(history[0].eventName, "Opened");
      assert.equal(history.length, w.txs.flatMap((t) => t.events).filter((e) => "id" in e.args && e.args.id === w.id).length);
    });
  }
});
