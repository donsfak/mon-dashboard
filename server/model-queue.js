// One request at a time to the local model.
//
// Ollama runs one request at a time on the 4 GB card (measured: a second request waits for
// the first to finish), and the dashboard is its only client. Queuing here rather than in
// Ollama means a call's timeout starts when the model actually works on it — not while it
// waits behind a 40 s translation group — and lets interactive work go first: a summary
// (someone is waiting for it) is served before the next line of a translation.

export const PRIORITY = { background: 0, interactive: 1 };

export function createModelQueue() {
  const waiting = [];   // { fn, priority, key, seq, resolve, reject }
  let running = false;
  let seq = 0;

  const pump = () => {
    if (running || waiting.length === 0) return;
    // Highest priority first, then first come first served
    let best = 0;
    for (let i = 1; i < waiting.length; i++) {
      const a = waiting[i], b = waiting[best];
      if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i;
    }
    const job = waiting.splice(best, 1)[0];
    running = true;
    // A job that throws or rejects must not block the queue
    Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => {
      running = false;
      pump();
    });
  };

  const run = (fn, { priority = PRIORITY.background, key } = {}) => new Promise((resolve, reject) => {
    waiting.push({ fn, priority, key, seq: seq++, resolve, reject });
    pump();
  });
  // Raises the priority of waiting calls with this key (e.g. a prefetched summary someone
  // now asks for); returns how many were raised. A running call is left as it is.
  run.promote = (key, priority) => {
    let raised = 0;
    for (const job of waiting) if (job.key === key && job.priority < priority) { job.priority = priority; raised++; }
    return raised;
  };
  run.size = () => waiting.length + (running ? 1 : 0);
  return run;
}

// The queue shared by every call to the local model in this process
export const onLocalModel = createModelQueue();
