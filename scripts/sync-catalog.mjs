#!/usr/bin/env node
// Refresh the card catalog from the public Objekt.top API.
//
// The simulator also does this automatically the first time you log in
// (and from the "同步卡目录" button in the UI). This script is for
// pre-warming a fresh deployment or cron-style refreshes:
//
//   npm start          # server running on :3000
//   npm run sync-catalog
//
// Override the target with COSMO_SIM_URL=https://your-host npm run sync-catalog
// No login is needed: syncCatalog only reads the public catalog
// (https://objekt.top/api/v1/collections?artist=<artist>&originals=false&ids=false)
// and upserts card metadata into the local database. Card images are
// cached lazily, when a card first enters someone's collection.

const base = (process.env.COSMO_SIM_URL ?? "http://localhost:3000").replace(/\/$/, "");

const res = await fetch(`${base}/api/syncCatalog`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
}).catch((err) => {
  console.error(`无法连接 ${base}：${err.message}`);
  console.error("先启动服务（npm run dev 或 npm start）再运行本脚本。");
  process.exit(1);
});

const data = await res.json().catch(() => null);
if (!res.ok) {
  console.error(`同步失败（HTTP ${res.status}）：${data?.error ?? "未知错误"}`);
  process.exit(1);
}

console.log(
  `卡目录同步完成：共 ${data.total} 张 ` +
    `(tripleS ${data.perArtist?.triples ?? "?"} / ARTMS ${data.perArtist?.artms ?? "?"} / idntt ${data.perArtist?.idntt ?? "?"})，` +
    `有缩略图 ${data.withThumb}、正面 ${data.withFront}、背面 ${data.withBack}。`,
);
