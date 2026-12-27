// A hidden host has no animation frames. The main thread still owns Rapier.
setInterval(() => postMessage(0), 1000 / 60);
