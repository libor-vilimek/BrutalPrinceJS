"use strict";

const { DAY_MS } = require("./statistics-days");

const HOUR_MS = 60 * 60 * 1000;

async function archiveIfDue(store) {
  const { status, finishedAt } = await store.dailyStatisticsStatus();
  if (status === "running" || (status === "completed" && Date.now() - finishedAt <= DAY_MS)) {
    return false;
  }
  // The same database lease protects manual starts and retries after a server restart.
  return store.startDailyStatistics();
}

function scheduleDailyStatistics(store) {
  const check = () => {
    archiveIfDue(store).catch(() => {
      // Driver errors may contain credentials.
      process.stderr.write("Could not check the statistics archive. Retrying in one hour.\n");
    });
  };
  check();
  const timer = setInterval(check, HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { archiveIfDue, scheduleDailyStatistics };
