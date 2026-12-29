// Headless check of the two-stage capture: Enemy -> Neutral -> Yours. Run with: node tests/capture.mjs
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

try {
  const { stepCapture, capturePhase, CAPTURE_TIME } = await server.ssrLoadModule("/src/capture.ts");
  check(capturePhase("red", "blue") === "neutralize", "enemy base starts with neutralize");
  check(capturePhase("neutral", "blue") === "capture", "neutral base is a capture pass");
  check(capturePhase("blue", "blue") === null, "own base needs nothing");

  // Enemy-owned: stage 1 takes CAPTURE_TIME and leaves it Neutral, not ours.
  const base = { owner: "red", progress: 0, capturing: null };
  let sawNeutral = false;
  let t = 0;
  const dt = 0.1;
  while (base.owner === "red" && t < CAPTURE_TIME * 2) {
    const s = stepCapture(base, "blue", dt);
    t += dt;
    check(s.phase === "neutralize", "phase is neutralize while red owns");
    if (s.neutralized) sawNeutral = true;
  }
  check(sawNeutral && base.owner === "neutral", "enemy base drops to neutral");
  check(Math.abs(t - CAPTURE_TIME) < 0.25, `stage 1 takes ~CAPTURE_TIME (${t.toFixed(2)}s)`);
  check(base.progress === 0, "progress resets after neutralizing");

  // Stage 2: another full pass claims it.
  t = 0;
  let captured = false;
  while (base.owner === "neutral" && t < CAPTURE_TIME * 2) {
    const s = stepCapture(base, "blue", dt);
    t += dt;
    check(s.phase === "capture", "phase is capture while neutral");
    if (s.captured) captured = true;
  }
  check(captured && base.owner === "blue", "neutral base is claimed by attacker");
  check(Math.abs(t - CAPTURE_TIME) < 0.25, `stage 2 takes ~CAPTURE_TIME (${t.toFixed(2)}s)`);

  // A neutral base takes only one pass.
  const n = { owner: "neutral", progress: 0, capturing: null };
  t = 0;
  while (n.owner === "neutral" && t < CAPTURE_TIME * 2) {
    stepCapture(n, "red", dt);
    t += dt;
  }
  check(n.owner === "red" && Math.abs(t - CAPTURE_TIME) < 0.25, "neutral base claimed in a single pass");

  // Owner never flips straight from enemy to attacker.
  const direct = { owner: "blue", progress: 0.999, capturing: "red" };
  stepCapture(direct, "red", 1);
  check(direct.owner === "neutral", "blue base goes to neutral first, never directly red");

  // A different faction taking over resets partial progress.
  const swap = { owner: "neutral", progress: 0.6, capturing: "blue" };
  stepCapture(swap, "red", 0.1);
  check(swap.progress < 0.1 && swap.capturing === "red", "switching attacker resets progress");

  // Owner standing in own base does nothing.
  const own = { owner: "blue", progress: 0.5, capturing: "red" };
  check(stepCapture(own, "blue", 1) === null && own.progress === 0 && own.owner === "blue", "owner presence clears progress");
} finally {
  await server.close();
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("capture ok");
