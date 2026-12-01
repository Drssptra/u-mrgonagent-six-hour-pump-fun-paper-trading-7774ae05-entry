import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2];
const ds = loadDataset(kit!);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const overrides = process.argv[3] ? JSON.parse(process.argv[3]) as Partial<Params> : {};
const r = simulate(ds, hello, createStrategy({ ...DEFAULT_PARAMS, ...overrides }));
const sol = (x: bigint) => Number(x) / 1e9;
const pnls = r.trips.map((t) => sol(t.pnl)).sort((a, b) => a - b);
const sum = pnls.reduce((a, b) => a + b, 0);
const wins = pnls.filter((x) => x > 0);
const losses = pnls.filter((x) => x <= 0);
console.log(`net ${sol(r.netPnl).toFixed(3)} fills ${r.fills} coins ${r.mints} trips ${r.trips.length} wins ${wins.length} dd ${r.maxDrawdown.toFixed(3)} failed ${r.failed}`);
console.log(`trip pnl: sum ${sum.toFixed(3)} median ${pnls[Math.floor(pnls.length / 2)]?.toFixed(4)} p10 ${pnls[Math.floor(pnls.length * 0.1)]?.toFixed(4)} p90 ${pnls[Math.floor(pnls.length * 0.9)]?.toFixed(4)} best ${pnls[pnls.length - 1]?.toFixed(3)} worst ${pnls[0]?.toFixed(4)}`);
console.log(`wins: n=${wins.length} avg +${(wins.reduce((a, b) => a + b, 0) / Math.max(1, wins.length)).toFixed(4)} total +${wins.reduce((a, b) => a + b, 0).toFixed(3)}`);
console.log(`losses: n=${losses.length} avg ${(losses.reduce((a, b) => a + b, 0) / Math.max(1, losses.length)).toFixed(4)} total ${losses.reduce((a, b) => a + b, 0).toFixed(3)}`);
console.log(`top5 trips: ${pnls.slice(-5).map((x) => x.toFixed(3)).join(', ')}`);
console.log(`net ex best: ${(sum - (pnls[pnls.length - 1] ?? 0)).toFixed(3)}  ex best2: ${(sum - (pnls[pnls.length - 1] ?? 0) - (pnls[pnls.length - 2] ?? 0)).toFixed(3)}  ex best5: ${(sum - pnls.slice(-5).reduce((a, b) => a + b, 0)).toFixed(3)}`);
