// Timers in a dedicated worker are not slowed down when the dashboard tab is in the background.
self.onmessage = (e) => { const { id, ms } = e.data; setTimeout(() => self.postMessage(id), ms); };
