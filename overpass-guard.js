(() => {
  "use strict";

  // Overpass allows very few simultaneous requests, so only one runs at a time.
  // Requests are grouped into lanes (init.lane): a newer request replaces a
  // waiting one only within its own lane. A replaced request rejects with a
  // SupersededError. It must never look like a successful empty result, because
  // callers cache what they receive.
  const nativeFetch = window.fetch.bind(window);
  const OVERPASS_HOSTS = new Set(["overpass-api.de", "overpass.kumi.systems"]);
  const QUIET_MS = 420;
  const BETWEEN_REQUESTS_MS = 120;
  const RETRY_WINDOW_MS = 3000;
  const BACKGROUND_LANE = "statewide";

  const waiting = new Map();
  const recentFailures = new Map();
  let active = null;
  let timer = null;

  function supersededError() {
    const error = new Error("Replaced by a newer map search");
    error.name = "SupersededError";
    return error;
  }

  function isOverpassRequest(input, init = {}) {
    try {
      const url = new URL(typeof input === "string" ? input : input?.url, location.href);
      return OVERPASS_HOSTS.has(url.hostname) && String(init.method || input?.method || "GET").toUpperCase() === "POST";
    } catch (_) {
      return false;
    }
  }

  function failedRecently(lane) {
    const failure = recentFailures.get(lane);
    return failure && Date.now() - failure.at < RETRY_WINDOW_MS ? failure : null;
  }

  // The slow statewide refresh gives way to searches someone is waiting for.
  function nextJob() {
    const jobs = [...waiting.values()];
    return jobs.find(job => job.lane !== BACKGROUND_LANE) || jobs[0];
  }

  function schedule() {
    clearTimeout(timer);
    const job = nextJob();
    if (active || !job) return;
    timer = setTimeout(() => run(job), Math.max(0, job.readyAt - Date.now()));
  }

  async function run(job) {
    waiting.delete(job.lane);
    active = job;
    try {
      // Time spent waiting must not count towards the caller's network timeout.
      job.init.onStart?.();
      const response = await nativeFetch(job.input, job.init);
      if (response.ok) recentFailures.delete(job.lane);
      else recentFailures.set(job.lane, {key: job.key, at: Date.now()});
      job.resolve(response);
    } catch (error) {
      recentFailures.set(job.lane, {key: job.key, at: Date.now()});
      job.reject(error);
    } finally {
      active = null;
      for (const next of waiting.values()) next.readyAt = Math.max(next.readyAt, Date.now() + BETWEEN_REQUESTS_MS);
      schedule();
    }
  }

  window.fetch = function guardedFetch(input, init = {}) {
    if (!isOverpassRequest(input, init)) {
      return nativeFetch(input, init);
    }

    const key = typeof init.body === "string" ? init.body : "";
    const lane = init.lane || "local";
    const older = waiting.get(lane);
    const failure = failedRecently(lane);

    // An older search retrying on the fallback server must not replace a newer one.
    if (failure && failure.key === key && older && older.key !== key) return Promise.reject(supersededError());

    return new Promise((resolve, reject) => {
      const delay = failure?.key === key ? BETWEEN_REQUESTS_MS : QUIET_MS;
      older?.reject(supersededError());
      waiting.set(lane, {input, init, key, lane, resolve, reject, readyAt: Date.now() + delay});
      schedule();
    });
  };
})();
