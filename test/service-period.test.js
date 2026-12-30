import { test } from "node:test";
import assert from "node:assert/strict";
import { applyServiceStatus, planEndDate, serviceProgress } from "../service-period.js";

const plan = { startDate:"2026-01-01", endDate:"2026-03-31", status:"Active" };
const transition = (client, status, day) => applyServiceStatus({...client,status},client,day);

test("PDC days include the first and last dates and respect calendar years", () => {
  assert.deepEqual(serviceProgress(plan,"2026-01-05"), {
    state:"active", currentState:"active", since:"", elapsed:5, total:90, remaining:85, months:3,
  });
  for (const [day, state, elapsed] of [
    ["2025-12-31","outside",0], ["2026-01-01","active",1],
    ["2026-03-31","active",90], ["2026-04-01","outside",90],
  ]) {
    const progress = serviceProgress(plan,day);
    assert.equal(progress.state,state);
    assert.equal(progress.elapsed,elapsed);
    assert.equal(progress.remaining,90-elapsed);
  }
  for (const [startDate, endDate, days] of [
    ["2026-01-01","2026-12-31",365], ["2024-01-01","2024-12-31",366],
    ["2023-05-01","2024-04-30",366], ["2024-03-01","2025-02-28",365],
  ]) {
    const annual = {startDate,planMonths:12};
    assert.equal(planEndDate(annual),endDate);
    assert.equal(serviceProgress(annual,endDate).total,days);
    assert.equal(serviceProgress(annual,endDate).elapsed,days);
  }
});

test("the saved plan takes priority over inference and partial dates do not invent totals", () => {
  assert.equal(planEndDate({startDate:"2024-01-31",planMonths:1}),"2024-02-28");
  assert.equal(planEndDate({startDate:"2025-01-31",planMonths:1}),"2025-02-27");
  assert.equal(planEndDate({startDate:"2026-12-15",planMonths:"2"}),"2027-02-14");
  const custom = serviceProgress({...plan,planMonths:4},"2026-01-10");
  assert.equal(custom.months,4);
  assert.equal(custom.total,90);
  assert.equal(serviceProgress({...plan,endDate:"2026-01-05"},"2026-01-02").months,null);
  for (const client of [{}, { startDate:"2026-01-01" }, { endDate:"2026-03-31" }]) {
    const {elapsed,total,remaining} = serviceProgress(client,"2026-01-05");
    assert.deepEqual([elapsed,total,remaining],[null,null,null]);
  }
});

test("pause cycles preserve service length through a long stop and later restart", () => {
  const paused = transition(plan,"Paused","2026-01-05");
  const stopped = transition(paused,"Stopped","2026-01-07");
  assert.equal(serviceProgress(stopped,"2026-05-01").elapsed,5);
  const resumed = transition(stopped,"Active","2026-05-05");
  assert.equal(resumed.endDate,"2026-07-29");
  assert.equal(serviceProgress(resumed,"2026-05-05").elapsed,5);
  assert.equal(serviceProgress(resumed,"2026-05-06").elapsed,6);
  const next = transition(transition(resumed,"Paused","2026-05-07"),"Active","2026-05-10");
  assert.equal(next.endDate,"2026-08-01");
  const progress = serviceProgress(next,"2026-05-11");
  assert.deepEqual([progress.elapsed, progress.total, progress.remaining, progress.months],[8,90,82,3]);
  assert.equal(serviceProgress(next,next.endDate).remaining,0);
  assert.equal(serviceProgress(next,"2026-01-06").state,"paused");
  assert.equal(serviceProgress(next,"2026-01-07").state,"stopped");
  assert.equal(serviceProgress(next,"2026-05-05").state,"active");
  assert.equal(serviceProgress(next,"2026-05-09").state,"paused");
  assert.deepEqual(transition(transition(next,"Stopped","2026-05-11"),"Active","2026-05-11"),next);
});
