"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate: flush } = require("node:timers/promises");
const { archiveIfDue, scheduleDailyStatistics } = require("../server/statistics-scheduler");

const hour = 3600000;
const now = Date.parse("2026-12-22T12:00:00Z");

test("archive checks on startup and hourly, counting manual completions across restarts", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now });
  let state = { status: "completed", finishedAt: new Date(now - 23 * hour) };
  let checks = 0;
  let starts = 0;
  const store = {
    async dailyStatisticsStatus() {
      checks++;
      return state;
    },
    async startDailyStatistics() {
      starts++;
      state = { status: "completed", finishedAt: new Date(), processedDays: 0 };
      return true;
    }
  };
  const stop = scheduleDailyStatistics(store);
  await flush();
  assert.equal(checks, 1);
  assert.equal(starts, 0);
  t.mock.timers.tick(hour - 1);
  assert.equal(checks, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(checks, 2);
  assert.equal(starts, 0, "exactly 24 hours is not overdue");
  t.mock.timers.tick(hour);
  await flush();
  assert.equal(starts, 1);
  stop();

  const stopAgain = scheduleDailyStatistics(store);
  await flush();
  assert.equal(checks, 4);
  assert.equal(starts, 1, "an empty successful run counts too");
  stopAgain();
  t.mock.timers.tick(hour);
  assert.equal(checks, 4);
});

test("archive starts on first use, retries failed or interrupted runs and skips active jobs", async () => {
  const starts = [];
  for (const status of ["idle", "running", "failed", "interrupted"]) {
    await archiveIfDue({
      dailyStatisticsStatus: async () => ({ status, finishedAt: status === "failed" ? new Date() : undefined }),
      startDailyStatistics: async () => starts.push(status)
    });
  }
  assert.deepEqual(starts, ["idle", "failed", "interrupted"]);
});

test("an unavailable database does not stop hourly checks or expose driver details", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const log = t.mock.method(process.stderr, "write", () => true);
  let available = false;
  let starts = 0;
  const stop = scheduleDailyStatistics({
    async dailyStatisticsStatus() {
      if (!available) {
        throw new Error("private connection string");
      }
      return { status: "idle" };
    },
    startDailyStatistics: async () => ++starts
  });
  await flush();
  assert.equal(starts, 0);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(log.mock.calls[0].arguments[0], /private/);
  available = true;
  t.mock.timers.tick(hour);
  await flush();
  assert.equal(starts, 1);
  stop();
});
