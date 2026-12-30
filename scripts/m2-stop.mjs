import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve('artifacts/m2');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

if (!existsSync(root)) {
  console.error('没有找到 artifacts/m2 目录；当前没有可停止的 M2 采集会话。');
  process.exit(1);
}

const sessions = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^(session|smoke-demo)-/.test(entry.name))
  .map((entry) => path.join(root, entry.name))
  .filter((dir) => existsSync(path.join(dir, 'active.json')));

const targets = [];
for (const dir of sessions) {
  let active;
  try {
    active = JSON.parse(readFileSync(path.join(dir, 'active.json'), 'utf8'));
  } catch {
    continue;
  }
  if (isAlive(active.pid)) {
    targets.push({ dir, pid: active.pid });
  }
}

if (targets.length === 0) {
  console.error(
    '没有发现正在运行的 M2 采集会话（没有活跃的 active.json/进程）。' +
      '若采集已经结束，请直接查看 artifacts/m2 下的日志目录；' +
      '若终端仍显示「记录中…」，说明外层 npm/cmd 卡住了，请关闭该终端窗口。',
  );
  process.exit(1);
}

for (const target of targets) {
  writeFileSync(
    path.join(target.dir, 'STOP'),
    `stop requested at ${new Date().toISOString()}\n`,
    'utf8',
  );
  console.log(`已请求结束采集：${target.dir}（PID ${target.pid}）`);
}

const deadline = Date.now() + 20000;
while (Date.now() < deadline && targets.some((target) => isAlive(target.pid))) {
  await sleep(300);
}

let pending = 0;
for (const target of targets) {
  const finished = existsSync(path.join(target.dir, 'summary.json')) && !isAlive(target.pid);
  if (finished) {
    console.log(`采集已结束并写出摘要：${path.join(target.dir, 'summary.json')}`);
  } else if (isAlive(target.pid)) {
    pending += 1;
    console.log(
      `进程仍在收尾（PID ${target.pid}），请再等几秒；若超过 15 秒仍不退出，` +
        '可关闭对应的终端窗口，events.jsonl 已保留。',
    );
  } else {
    pending += 1;
    console.log(`进程已退出但未见 summary.json：${target.dir}；请保留该目录下的 events.jsonl。`);
  }
}

if (pending > 0) process.exit(1);
