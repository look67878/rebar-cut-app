importScripts('solver.js');
self.onmessage = (e) => self.postMessage(RebarSolver.solve(e.data));
